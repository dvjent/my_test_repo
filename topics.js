export const topicLimit=5;
export function topicKey(value){
  if(typeof value!=='string') return '';
  const key=value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
  return key.length<=32 && /[\p{L}\p{N}]/u.test(key) && !/[\p{Cc}\p{Cf}]/u.test(key) ? key : '';
}
