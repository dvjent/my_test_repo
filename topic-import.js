import readXlsxFile from 'read-excel-file';
import Papa from 'papaparse';
import {ruleKey} from './trends.js';

export async function preview(file,current){
  if(!file || file.size>2097152) throw Error('Choose a CSV or XLSX file up to 2 MB.');
  let rows;
  if(/\.xlsx$/i.test(file.name)){
    rows=await readXlsxFile(file,{sheet:1});
  }else if(/\.csv$/i.test(file.name)){
    const csv=Papa.parse(await file.text(),{skipEmptyLines:'greedy',delimitersToGuess:[',',';','\t']});
    if(csv.errors.some(e=>e.code!=='UndetectableDelimiter')) throw Error('Check CSV quoting and delimiters.');
    rows=csv.data;
  }else throw Error('Choose an XLSX or CSV file.');
  const header=rows.shift()?.map(x=>String(x).trim().toLowerCase())||[];
  const phrase=header.indexOf('phrase'),action=header.indexOf('action');
  if(phrase<0 || action<0) throw Error('The first row must contain Phrase and Action columns.');
  const seen=new Map(),before=new Set(current);
  const add=[],remove=[];
  rows.forEach((row,i)=>{
    if(row.every(v=>v==null || v==='')) return;
    const op=String(row[action]??'').trim().toLowerCase();
    if(op==='skip') return;
    const key=ruleKey(row[phrase]);
    if(!key || !['add','remove'].includes(op)) throw Error('Check row '+(i+2)+'. Use 1–32 characters and Add, Remove or Skip.');
    if(seen.has(key)){
      if(seen.get(key)!==op) throw Error('Conflicting actions on row '+(i+2)+'.');
      return;
    }
    seen.set(key,op);
    if(op==='add' && !before.has(key)) add.push(key);
    if(op==='remove' && before.has(key)) remove.push(key);
  });
  return {add,remove};
}
