# 10XAgents 0.4 access center

The WPF host owns the Windows Credential Manager integration and launches the bundled Node runtime on a private loopback port. The runtime serves site access, API vault management and the registered project catalog. The same stdio MCP entry point serves existing harness clients. Credentials are consumed inside the Windows host.

HTTP requires the exact loopback host and private session cookie. POST also requires the same origin. Static files and actions are allowlisted. The host supports only site and API-vault bridge messages and local file/folder pickers. Chat, group chat, model completion, scheduling and agent dispatch have no public route or startup service.

The project registry imports visible legacy project records once, explicitly selects metadata fields, preserves identifiers and writes atomically under the private data root. Credential references are scoped to a registered site. MCP project reads provide saved metadata. The host retains its legacy data files, credentials and stored account profiles.

The adapter authenticates a unique live host and verifies the Windows process identity. Only the immutable launch record for a single live candidate permits session reuse. Host ambiguity fails closed. Tool results are obtained afresh. Mutations require the existing operation confirmations, and a request with an uncertain result is never replayed automatically.

The installed stdio adapter starts the backend on first use and passes its data root explicitly. Concurrent clients share the host for that root. The host initializes WebView2 only when its window is opened. Tool discovery works offline. The MCP timeline applies site and attention filters before paging, omits unstructured historical messages, and excludes its own observation requests from the returned rows and totals.

Every supported MCP tool invocation creates a local request record, including validation and discovery failures. The adapter records the MCP client name from initialization. A harness can supply an optional display name in `params._meta["io.10xagents/actor"]` and a stable UUID in `params._meta["io.10xagents/request-id"]` across deliberate attempts within one MCP session. These fields only describe requests. They grant no permissions and trigger no retries.

The timeline distinguishes total execution time, time spent awaiting remote protocol calls, measured file or HTTP body bytes, and UTF-8 JSON-RPC message sizes (excluding line framing). Unknown measurements remain null. Local journals contain operation metadata and resource names. A summary groups only explicitly correlated attempts. The attention filter includes errors, repeated attempts and successes taking at least three times the median and at least 250 ms extra against 8–40 earlier comparable successes.
