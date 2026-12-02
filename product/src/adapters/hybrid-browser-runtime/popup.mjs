const view=document.querySelector('#health');
const show=response=>{
 view.textContent=JSON.stringify(response,null,2);
 if(!response.ok)return;
 const {provider,posPreview,posOrder,enrollment}=response.result;
 const isPos=provider==='pancake-pos';
 document.querySelector('#pos-context').hidden=!isPos;
 for(const id of ['start','stop','upload','diagnostic'])document.querySelector('#'+id).hidden=isPos;
 document.querySelector('#confirm-pos-order').disabled=!posPreview||['unauthorized','blocked','expired','disconnected'].includes(enrollment);
 document.querySelector('#pos-preview').textContent=posPreview?'Shop '+posPreview.shopId+' · Order '+posPreview.orderId:'';
 document.querySelector('#pos-result').textContent=posOrder?'Native status '+(posOrder.nativeStatus??'UNKNOWN')+' · Technical receipt '+posOrder.receiptId+' · Coverage UNKNOWN':'';
};
for(const kind of ['start','stop','upload','disconnect','preview-pos-order','confirm-pos-order'])document.querySelector('#'+kind).addEventListener('click',async()=>show(await chrome.runtime.sendMessage({kind})));
document.querySelector('#configure').addEventListener('click',async()=>{
 try{const origin=new URL(document.querySelector('#origin').value).origin;
 if(!await chrome.permissions.request({origins:[origin+'/*']}))throw Error('permission denied');
 const enrollment=JSON.parse(document.querySelector('#enrollment').value);
 show(await chrome.runtime.sendMessage({kind:'configure',origin,enrollment,fixture:chrome.runtime.getManifest().optional_host_permissions?.includes('http://127.0.0.1/*')}));document.querySelector('#enrollment').value='';
 }catch{show({ok:false,code:'CONFIGURATION_REFUSED'});}
});
document.querySelector('#diagnostic').addEventListener('click',async()=>{
 if(!await chrome.permissions.request({permissions:['debugger']}))return show({ok:false,code:'DIAGNOSTIC_PERMISSION_DENIED'});
 show(await chrome.runtime.sendMessage({kind:'diagnostic'}));
});
show(await chrome.runtime.sendMessage({kind:'status'}));
