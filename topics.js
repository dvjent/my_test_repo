export const topicLimit=5;
export function topicKey(value){
  if(typeof value!=='string') return '';
  const key=value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
  return key.length<=32 && /[\p{L}\p{N}]/u.test(key) && !/[\p{Cc}\p{Cf}]/u.test(key) ? key : '';
}

export const countries='AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
export const genders=['Man','Woman','Nonbinary','Other'];
export const fallbackSeconds=5;

export function preferences(data,filters){
  const pick=(on,values,value)=>on && values.includes(value)?value:'';
  return {
    country:pick(filters.country,countries,data.country),
    destination:pick(filters.country,countries,data.destination),
    worldwide:data.worldwide!==false,
    gender:pick(filters.gender,genders,data.gender),
    seeking:pick(filters.gender,genders,data.seeking)
  };
}

// Each person's country timer runs independently. Gender is always mutual.
export function accepts(a,b){
  return (!a.seeking || a.seeking===b.gender) &&
    (!a.destination || a.destination===b.country || (a.worldwide && a.flexible));
}
