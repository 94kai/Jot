import {createRoot} from 'react-dom/client';
import {AiApp} from './panel.jsx';

let handler=null;
let pending=null;

export function openAi(scope){
  if(handler)handler(scope);
  else pending=scope;
}
export function mountAi(bridge){
  const host=document.createElement('div');
  host.id='ai-host';
  document.body.append(host);
  createRoot(host).render(<AiApp bridge={bridge} onReady={open=>{
    handler=open;
    if(pending){const scope=pending;pending=null;open(scope)}
  }}/>);
}
