// Adapted from Labs Library components/storage.js, blob b3242e391efffcd608db3d5ae8d19088da3c1b13.
export function readLocal(key){const value=localStorage.getItem(key);return value?JSON.parse(value):null}
export function writeLocal(key,state){localStorage.setItem(key,JSON.stringify(state))}
export function download(name,content,type='application/json'){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
