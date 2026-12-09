import {useEffect,useMemo,useRef} from 'react';
import {marked} from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({gfm:true,breaks:true});

export function Markdown({text}){
  const ref=useRef(null);
  const html=useMemo(()=>DOMPurify.sanitize(marked.parse(String(text||'')),{ADD_ATTR:['target']}),[text]);
  useEffect(()=>{
    for(const link of ref.current?.querySelectorAll('a')||[]){
      link.target='_blank';
      link.rel='noopener noreferrer';
    }
  },[html]);
  return <div className="ai-md" ref={ref} dangerouslySetInnerHTML={{__html:html}}/>;
}
