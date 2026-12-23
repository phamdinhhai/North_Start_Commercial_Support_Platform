import {useEffect,useState,type ReactNode} from 'react';
import {northStart,useSession} from '@/providers/north-start';
import {Badge} from '@/components/ui/badge';
import {
  beginRemoteLoad,
  resolveRemoteError,
  resolveRemoteSuccess,
  selectVisibleRemoteState,
  type RemoteState,
} from './remote-state';

export function useRemote<T>(path:string|null,revision=0,options?:{readonly redirectOnForbidden?:boolean}){
  const {generation}=useSession();
  const redirectOnForbidden=options?.redirectOnForbidden??false;
  const [state,setState]=useState<RemoteState<T>>(()=>({loading:Boolean(path)}));
  useEffect(()=>{
    let alive=true;
    const controller=new AbortController();
    setState(prev=>beginRemoteLoad(prev,path,generation));
    if(!path){
      return()=>{alive=false;controller.abort();};
    }
    northStart.request<T>(path,{signal:controller.signal,redirectOnForbidden})
      .then(data=>{
        if(alive)setState(resolveRemoteSuccess(data,path,generation));
      })
      .catch(e=>{
        if(alive)setState(resolveRemoteError<T>(e,path,generation));
      });
    return()=>{alive=false;controller.abort();};
  },[path,revision,generation,redirectOnForbidden]);
  return selectVisibleRemoteState(state,path,generation);
}
export function PageTitle({eyebrow,title,description,action}:{eyebrow?:string;title:string;description?:string;action?:ReactNode}){return <div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div>{eyebrow&&<p className="mb-2 text-xs font-semibold uppercase tracking-wide text-primary">{eyebrow}</p>}<h1 className="break-words text-2xl font-semibold tracking-tight md:text-3xl">{title}</h1>{description&&<p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>}</div>{action}</div>;}
export function StatusBadge({value}:{value:string}){const label=value==='FollowUp'?'FollowUp':value;const good=['completed','Won','accepted'].includes(value);return <Badge variant="outline" className={good?'border-teal-200 bg-teal-50 text-teal-800':'bg-slate-50 text-slate-600'}>{label}</Badge>;}
export function EmptyState({title,children}:{title:string;children?:ReactNode}){return <div className="rounded-xl border border-dashed bg-white p-10 text-center"><h3 className="font-semibold">{title}</h3><div className="mt-2 text-sm text-muted-foreground">{children}</div></div>;}
export function ErrorNotice({message}:{message?:string}){return message?<div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{message}</div>:null;}
