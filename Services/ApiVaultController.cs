using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TenXAccess.Core;

namespace TenXMultiSpace.Services;

// Secrets are owned by the Windows host. The loopback runtime only receives safe metadata.
public static class ApiVaultController
{
    private static ApiKeyStore? store;
    public static void Configure(string dataRoot) => store ??= new ApiKeyStore(dataRoot);
    private static ApiKeyStore Store => store ??= new ApiKeyStore(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "10XAgents"));
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromMinutes(10) };

    private static HttpRequestMessage Request(HttpMethod method, string endpoint, string key, string baseUrl)
    {
        var request = new HttpRequestMessage(method, baseUrl + endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Add("X-Title", "10XAgents private API vault");
        return request;
    }

    private static async Task<JObject> SendAsync(HttpRequestMessage request)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        using (request)
        using (var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token))
        {
            if (response.StatusCode == HttpStatusCode.Unauthorized || response.StatusCode == HttpStatusCode.Forbidden)
                throw new InvalidDataException("کلید سرویس پذیرفته نشد (HTTP " + (int)response.StatusCode + ").");
            if (!response.IsSuccessStatusCode)
            {
                var errorBody=await response.Content.ReadAsStringAsync(deadline.Token);
                string detail="";
                try{detail=JObject.Parse(errorBody)["error"]?["message"]?.ToString()??"";}catch(JsonException){}
                var secret=request.Headers.Authorization?.Parameter;
                if(!string.IsNullOrEmpty(secret))detail=detail.Replace(secret,"[redacted]",StringComparison.Ordinal);
                detail=detail.Replace('\r',' ').Replace('\n',' ');
                if(detail.Length>300)detail=detail[..300];
                var retry=response.Headers.RetryAfter?.ToString();
                throw new InvalidDataException("سرویس API پاسخ موفق نداد (HTTP " + (int)response.StatusCode + ")."+(detail.Length>0?" "+detail:"")+(!string.IsNullOrEmpty(retry)?" Retry-After: "+retry:"") );
            }
            var bytes = await response.Content.ReadAsByteArrayAsync(deadline.Token);
            try { return JObject.Parse(Encoding.UTF8.GetString(bytes)); }
            catch (JsonException) { throw new InvalidDataException("پاسخ JSON سرویس معتبر نیست."); }
        }
    }

    private static bool Zero(JToken? value) => decimal.TryParse(value?.ToString(), NumberStyles.Float,
        CultureInfo.InvariantCulture, out var amount) && amount == 0;

    private static bool Free(JToken model)
    {
        var pricing = model["pricing"];
        return pricing is JObject prices && Zero(pricing["prompt"]) && Zero(pricing["completion"])
            && prices.Properties().All(property => Zero(property.Value));
    }

    private static async Task<JToken[]> FreeModelsAsync(string key, (string Provider, string BaseUrl, bool FreeOnly) connection)
    {
        var data = await SendAsync(Request(HttpMethod.Get, "models", key, connection.BaseUrl));
        return (data["data"] as JArray ?? new JArray()).Where(model => (!connection.FreeOnly || Free(model))
            && (model["architecture"]?["input_modalities"] is not JArray input || input.Any(x => x.ToString() == "text"))
            && (model["architecture"]?["output_modalities"] is not JArray output || output.Any(x => x.ToString() == "text")))
            .ToArray();
    }

    public static async Task<object> HandleAsync(string? action, JObject payload)
    {
        if (action == "api_status")
            return Store.Status();

        if (action == "api_save_key")
        {
            return Store.Add(payload["name"]?.ToString() ?? "", payload["key"]?.ToString() ?? "", payload["provider"]?.ToString() ?? "openrouter", payload["baseUrl"]?.ToString(), payload["freeOnly"]?.Value<bool?>() ?? true);
        }

        if (action == "api_remove_key")
        {
            return Store.Remove(payload["keyId"]?.ToString() ?? "");
        }
        if (action == "api_rename_key") return Store.Rename(payload["keyId"]?.ToString() ?? "", payload["name"]?.ToString() ?? "");
        if (action == "api_select_key") return Store.Select(payload["keyId"]?.ToString() ?? "");
        var selectedKeyId = Store.SelectedId(payload["keyId"]?.ToString());
        var connection = Store.Connection(selectedKeyId);
        if(connection.Provider=="cline-cli") {
            if(action!="api_models")throw new InvalidDataException("این حساب از مسیر رسمی Cline CLI اجرا می‌شود؛ کلید API عمومی مصرف نمی‌شود.");
            const string source="https://api.cline.bot/api/v1/ai/cline/recommended-models";
            var catalog=await SendAsync(new HttpRequestMessage(HttpMethod.Get,source));
            if(catalog["free"] is not JArray free)throw new InvalidDataException("ساختار فهرست رایگان Cline تغییر کرده است؛ مدلی انتخاب نشد.");
            return new {provider="cline-cli",source,readAt=DateTimeOffset.UtcNow.ToString("O"),freeOnly=true,
                models=free.Select(model=>new {id=model["id"]?.ToString(),name=model["name"]?.ToString(),free=true,inputModalities=new[]{"text"},supportedParameters=new[]{"tools"},toolTransport="host-json"}).Where(model=>!string.IsNullOrEmpty(model.id)).ToArray()};
        }
        var storedKey = Store.ReadSecret(selectedKeyId);
        if (action == "api_test")
        {
            var response = await SendAsync(Request(HttpMethod.Get, connection.Provider=="openrouter"?"key":"models", storedKey, connection.BaseUrl));
            if(connection.Provider!="openrouter")return new {connected=true,provider=connection.Provider,authenticationVerified=false,source="models endpoint; completion auth remains unproven"};
            return new { connected = true, provider = connection.Provider, isFreeTier = response["data"]?["is_free_tier"]?.Value<bool>(),
                limitRemaining=response["data"]?["limit_remaining"]?.Value<decimal?>(),limit=response["data"]?["limit"]?.Value<decimal?>(),rateLimit=response["data"]?["rate_limit"] };
        }
        if (action == "api_models")
        {
            var models = await FreeModelsAsync(storedKey, connection);
            return new { provider = connection.Provider, readAt = DateTimeOffset.UtcNow.ToString("O"),
                freeOnly=connection.FreeOnly, models = models.Select(model => new { apiFormat="openai-chat-completions", toolSupport=model["supported_parameters"] is JArray ? "declared" : "unknown", free=Free(model), id = model["id"]?.ToString(), name = model["name"]?.ToString(),
                    contextLength = model["context_length"]?.Value<int?>(),
                    huggingFaceId = model["hugging_face_id"]?.ToString(),
                    inputModalities = model["architecture"]?["input_modalities"],
                    supportedParameters = model["supported_parameters"] }).Where(model => !string.IsNullOrEmpty(model.id))
                    .OrderBy(model => model.name, StringComparer.OrdinalIgnoreCase).ToArray() };
        }
        if (action == "api_complete")
        {
            var modelId = payload["model"]?.ToString() ?? "";
            var prompt = payload["prompt"]?.ToString().Trim() ?? "";
            var messages = payload["messages"] as JArray;
            if (modelId.Length is < 2 or > 200 || (messages == null && prompt.Length < 1))
                throw new InvalidDataException("مدل یا متن درخواست معتبر نیست.");
            var models = await FreeModelsAsync(storedKey, connection);
            if (!models.Any(model => model["id"]?.ToString() == modelId))
                throw new InvalidDataException("این مدل اکنون در فهرست مجاز مدل‌های همین سرویس نیست؛ درخواست ارسال نشد.");
            var body = new JObject { ["model"] = modelId,
                ["messages"] = messages ?? new JArray(new JObject { ["role"] = "user", ["content"] = prompt }) };
            if(connection.Provider=="openrouter")body["provider"]=new JObject { ["require_parameters"] = true, ["max_price"] = new JObject { ["prompt"] = 0, ["completion"] = 0 } };
            if (payload["tools"] is JArray tools && tools.Count > 0) body["tools"] = tools;
            var request = Request(HttpMethod.Post, "chat/completions", storedKey, connection.BaseUrl);
            request.Content = new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json");
            var response = await SendAsync(request);
            if (payload.Value<bool?>("verifyModel") == true && response.Value<string>("model") != modelId)
                throw new InvalidDataException("The hosting task provider did not confirm the exact approved model.");
            var answer = response["choices"]?.FirstOrDefault()?["message"]?["content"]?.ToString() ?? "";
            var message = response["choices"]?.FirstOrDefault()?["message"];
            if (string.IsNullOrWhiteSpace(answer) && !(message?["tool_calls"] is JArray calls && calls.Count > 0))
                throw new InvalidDataException("سرویس پاسخی برنگرداند؛ نتیجهٔ موفق ثبت نشد. finish_reason="+(response["choices"]?.FirstOrDefault()?["finish_reason"]?.ToString()??"missing")+"; choices="+(response["choices"] as JArray)?.Count+"; request="+response["id"]?.ToString());
            return new { provider = connection.Provider, model = modelId, text = answer,
                message, finishReason = response["choices"]?.FirstOrDefault()?["finish_reason"]?.ToString(),
                promptTokens = response["usage"]?["prompt_tokens"]?.Value<int?>(),
                completionTokens = response["usage"]?["completion_tokens"]?.Value<int?>(),
                completedAt = DateTimeOffset.UtcNow.ToString("O") };
        }
        throw new InvalidDataException("عملیات مخزن API مجاز نیست.");
    }
}
