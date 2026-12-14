import { useState,useEffect,useRef } from 'react';
import { useLedgerData } from '../state/ledger-data';
import { addTimer,removeTimer,normalizeTimers,formatRemaining,parseDuration } from '../timers.mjs';
import { useI18n } from '../preferences-bindings';
import { feedback } from '../workspace-dock';

export function VoiceControl({ index, steps, navigate, setRunning, startPreset }) {
  const {locale}=useI18n();
  const en=locale==='en';
  const [active,setActive]=useState(false);
  const [failed,setFailed]=useState(false);
  const latest=useRef(null);
  const say=()=>{
    if(!window.speechSynthesis || !window.SpeechSynthesisUtterance)return;
    const step=steps[index];
    const message=new SpeechSynthesisUtterance(typeof step==='string'? (index+1)+'. '+step : String(index+1));
    message.lang=en?'en-US':'zh-CN';
    speechSynthesis.cancel();
    speechSynthesis.speak(message);
  };
  latest.current=(action,ms)=>{
    if(action==='next'||action==='back') navigate(action==='next'?1:-1);
    if(action==='timer')startPreset(ms);
    if(action==='pause'||action==='resume')setRunning(action==='resume');
    if(action==='repeat')say();
    if(action==='lock')setActive(false);
  };
  useEffect(()=>{
    if(!active)return;
    let disposed=false,stop;
    const end=()=>{if(!disposed)setActive(false);};
    import('../../runtime/voice-bench').then(({listen})=>{
      if(!disposed)stop=listen(locale,(...args)=>latest.current(...args),end);
    }).catch(()=>{if(!disposed){setFailed(true);end();}});
    return ()=>{disposed=true;stop?.();window.speechSynthesis?.cancel();};
  },[active,locale]);
  useEffect(()=>{ if(active)say(); },[active,index]);
  if(!globalThis.SpeechRecognition && !globalThis.webkitSpeechRecognition)return null;
  const info=en?'Browser recognition may send audio to its provider. Say next, back, repeat, timer 5 min, pause, resume, lock.':'浏览器识别可能将语音发送给服务商。可说下一步、上一步、重复、计时 5 分钟、暂停、继续、锁定。';
  return <details><summary>{en?'Voice':'语音'}</summary>
    <small>{info}</small>
    <button type="button" className="control" aria-pressed={active} onClick={()=>{setActive(!active);setFailed(false);}}>
      {active?(en?'Mute mic':'关闭麦克风'):(en?'Start microphone':'开启麦克风')}
    </button>{failed && <span role="alert">{en?'Microphone unavailable':'麦克风不可用'}</span>}
  </details>;
}

export function ParallelTimers(){
  const [timers,save]=useLedgerData('timers',normalizeTimers);
  const [now,setNow]=useState(Date.now);
  const [name,setName]=useState('');
  const [duration,setDuration]=useState('5m');
  const {locale}=useI18n();
  const en=locale==='en';
  const previous=useRef(now);
  useEffect(()=>{
    const id=setInterval(()=>setNow(Date.now()),500);
    return ()=>clearInterval(id);
  },[]);
  useEffect(()=>{
    if(timers.some(x=>x.endAt>previous.current&&x.endAt<=now)) feedback('timer');
    previous.current=now;
  },[now,timers]);
  return <div className="bench-lanes">
    {timers.slice(0,4).map(x=><button key={x.id} type="button" className="control" onClick={()=>void save(list=>removeTimer(list,x.id))}
      title={en?'Remove timer':'移除计时器'}>{x.label} · {x.endAt<=now?'+':''}{formatRemaining(Math.abs(x.endAt-now))} ×</button>)}
    {timers.length<4 && <form onSubmit={e=>{
      e.preventDefault();
      const ms=parseDuration(duration);
      if(ms)void save(list=>list.length>=4?list:addTimer(list,{label:name.trim()||'T'+(list.length+1),ms}));
      setName('');
    }}>
      <input className="control" aria-label={en?'Name':'名称'} placeholder={en?'Name':'计时名称'} value={name} onChange={e=>setName(e.target.value)}/>
      <input className="control" aria-label={en?'Duration':'时长'} value={duration} onChange={e=>setDuration(e.target.value)}/>
      <button type="submit" className="control" disabled={!parseDuration(duration)}>{en?'+ Timer':'+ 计时'}</button>
    </form>}
  </div>;
}
