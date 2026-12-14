export type VoiceAction='next'|'back'|'repeat'|'pause'|'resume'|'lock'|'timer';
const commands:Record<string,VoiceAction>={
  下一步:'next',next:'next',上一步:'back',back:'back',重复:'repeat',repeat:'repeat',
  暂停:'pause',pause:'pause',继续:'resume',resume:'resume',锁定:'lock',lock:'lock',
};
/** @internal */
export function voiceAction(text:string):[VoiceAction,number?]|null {
  const s=text.trim().toLowerCase().replace(/[。.!]+$/,'');
  if(Object.hasOwn(commands,s)) return [commands[s]!];
  const m=s.match(/^(?:计时|timer)\s*(\d+(?:\.\d+)?)\s*(?:分钟|min(?:utes?)?)$/);
  return m && Number(m[1])>0 && Number(m[1])<=1440 ? ['timer',Number(m[1])*60000] : null;
}
type Engine={
  lang:string; continuous:boolean;start():void;abort():void;
  onresult:(e:{resultIndex:number;results:ArrayLike<ArrayLike<{transcript:string}>>})=>void;
  onend:()=>void;onerror:()=>void;
};
type VoiceHost={ SpeechRecognition?: new()=>Engine; webkitSpeechRecognition?: new()=>Engine };
export function listen(locale:string, emit:(action:VoiceAction,ms?:number)=>void, end:()=>void) {
  const host=window as VoiceHost;
  const Engine=host.SpeechRecognition??host.webkitSpeechRecognition;
  if (!Engine) return;
  const r=new Engine();
  r.lang=locale==='en'?'en-US':'zh-CN';
  r.continuous=true;
  let live=true;
  r.onresult=e=>{
    if (!live || window.speechSynthesis?.speaking) return;
    const action=voiceAction(e.results[e.resultIndex]?.[0]?.transcript??'');
    if (action) emit(...action);
  };
  r.onend=r.onerror=()=>{if(live) end(); live=false;};
  r.start();
  return ()=>{live=false;r.abort();};
}
