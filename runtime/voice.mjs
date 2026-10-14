import fs from 'node:fs';

export function voiceCapabilities(){
 const available=!!process.env.OPENAI_API_KEY;
 return {available,formats:['audio/wav','audio/mpeg','audio/mp4','audio/webm','audio/ogg','audio/flac'],error:available?null:'تبدیل صدا به متن به اتصال API نیاز دارد؛ ورود ChatGPT حساب‌های فعلی کافی نیست.'};
}
export async function transcribeAudio({file,attachment}){
 if(!process.env.OPENAI_API_KEY)throw Object.assign(new Error(voiceCapabilities().error),{status:503});
 const body=new FormData();body.set('model','gpt-transcribe');body.set('file',new Blob([fs.readFileSync(file)],{type:attachment.mime}),attachment.name);
 const response=await fetch('https://api.openai.com/v1/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY},body,signal:AbortSignal.timeout(60000)});
 if(!response.ok)throw Object.assign(new Error('تبدیل صدا موفق نشد؛ پاسخ سرویس: HTTP '+response.status),{status:502});
 const data=await response.json();if(typeof data.text!=='string'||!data.text.trim())throw Object.assign(new Error('متن معتبری از صدا دریافت نشد؛ ضبط و وضوح صدا را بررسی کنید.'),{status:422});
 return data.text;
}
