// Save a recoverable copy before replacing an unreadable order book.
(function (root) {
  'use strict';
  let recovery = null;
  let unreadable = false;
  function parse(raw) {
    if (raw === null) return null;
    try {
      const book=JSON.parse(raw);
      return Array.isArray(book?.orders) && book.orders.every(o=>o && typeof o.id === 'string' && o.id)
        ? book : null;
    } catch { return null; }
  }
  function warn() {
    if (!root.document?.createElement || document.getElementById('saved-book-warning')) return;
    const place=document.querySelector('#notice');
    if (!place) return;
    const note=document.createElement('p');
    note.id='saved-book-warning';
    note.setAttribute('role','status');
    note.className='journey-notes';
    note.append(unreadable?'浏览器暂时无法读取这台设备的测算记录。':'一份测算记录无法读取，原始内容已保留。');
    if (recovery) {
      const button=document.createElement('button');
      button.type='button';button.textContent='下载原始记录';
      button.addEventListener('click',()=>{
        const url=URL.createObjectURL(new Blob([recovery.raw],{type:'application/octet-stream'}));
        const link=document.createElement('a');
        link.href=url;link.download='海南税茂-原始测算记录.txt';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      });
      note.append(' ',button);
    }
    place.before(note);
  }
  const checkedBackups=new Set();
  function findBackup(key) {
    if(recovery || checkedBackups.has(key))return;
    checkedBackups.add(key);
    const backup=localStorage.getItem(key+'.last-recovery');
    const raw=backup?.startsWith(key+'.recovery.')?localStorage.getItem(backup):null;
    if(raw!==null){recovery={key,raw};warn();}
  }
  function read(key,previous) {
    const empty=()=>({book:{version:'1.6',orders:[],active:''},legacy:false});
    try {
      const current=localStorage.getItem(key);
      let book=parse(current);
      if (book) {
        findBackup(key);
        return {book,legacy:false};
      }
      if (current!==null) { recovery={key,raw:current};warn(); }
      const old=localStorage.getItem(previous);
      book=parse(old);
      if (book) return {book,legacy:true};
      if (old!==null && current===null) { recovery={key:previous,raw:old};warn(); }
    } catch { unreadable=true;warn(); }
    return empty();
  }
  function write(key,book,valid=parse) {
    // Check at the point of writing, including when another tab damaged the record.
    const current=localStorage.getItem(key);
    findBackup(key);
    if (current!==null && !valid(current)) {
      recovery={key,raw:current};warn();
      let slot=1, backup, saved;
      do {
        backup=key+'.recovery.'+slot++;
        saved=localStorage.getItem(backup);
      } while(saved!==null&&saved!==current);
      if(saved===null)localStorage.setItem(backup,current);
      if(localStorage.getItem(backup)!==current)throw Error('请先下载原始测算记录。');
      localStorage.setItem(key+'.last-recovery',backup);
    }
    localStorage.setItem(key,JSON.stringify(book));
  }
  function writeProgress(key,state) {
    write(key,state,raw=>{
      try { const prior=JSON.parse(raw);return prior && typeof prior==='object' && typeof prior.story==='string'; }
      catch { return false; }
    });
  }
  const api={read,write,writeProgress};
  root.HainanOrderStorage=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
