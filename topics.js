export const defaultTopicLimit=5;
export function topicKey(value){
  if(typeof value!=='string') return '';
  const key=value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
  if(key==='skydiving') return 'sky diving';
  return key.length<=32 && /[\p{L}\p{N}]/u.test(key) && !/[\p{Cc}\p{Cf}]/u.test(key) ? key : '';
}

export const countries='AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
export const genders=['Man','Woman','Nonbinary','Other'];
export const languages='af ak am ar as az be bg bn bo bs ca ceb co cs cy da de el en eo es et eu fa fi fil fr ga gd gl gu ha he hi hr ht hu hy id ig is it ja jv ka kk km kn ko ku ky la lo lt lv mg mi mk ml mn mr ms mt my ne nl no or pa pl ps pt ro ru sd si sk sl so sq sr su sv sw ta te th tr uk ur uz vi wo xh yo zh zu bi bm dv dz fo gn kl pap pau rn rw sg sm sn st tg ti tk tkl to tpi tvl'.split(' ');
export const fallbackSeconds=5;

export function preferences(data,filters){
  const pick=(on,values,value)=>on && values.includes(value)?value:'';
  const list=(on,allowed,values)=>on && Array.isArray(values)
    ? [...new Set(values.filter(code=>allowed.includes(code)))]:[];
  return {
    country:pick(filters.country,countries,data.country),
    destinations:list(filters.country,countries,data.destinations??[data.destination]),
    worldwide:data.worldwide!==false,
    languages:list(filters.language,languages,data.languages),
    anyLanguage:data.anyLanguage!==false,
    gender:pick(filters.gender,genders,data.gender),
    seeking:pick(filters.gender,genders,data.seeking)
  };
}

// Both users must permit a mismatch, each on their own queue timer.
export function languageMatch(a,b){
  const shared=a.languages.find(code=>b.languages.includes(code));
  if(shared) return shared;
  const open=p=>!p.languages.length || (p.anyLanguage && p.flexible);
  return open(a) && open(b)?'':null;
}
export function accepts(a,b){
  return (!a.seeking || a.seeking===b.gender) &&
    (!a.destinations.length || a.destinations.includes(b.country) || (a.worldwide && a.flexible));
}

// Display names and the common topics already eligible before custom trends.
export const publicTopics=new Map([
  'Sky Diving','Racing','Weather','Music','Late Night','Travel','Movies','Gaming','Games','Sports','Food','Cooking','Books',
  'Art','Anime','Photography','Fitness','Football','Soccer','Basketball','Tennis','Cricket',
  'Dancing','Dance','Singing','Guitar','Pop','Hip Hop','Rock','K-pop','Rap','Jazz','Concerts',
  'Fashion','Pets','Dogs','Cats','Nature','Hiking','Camping','Cars','Coffee','Comedy','Memes',
  'Technology','Tech','Programming','Science','Space','History','Culture','Languages','English',
  'Spanish','French','Friends','Friendship','Chat','Dating','Relationships','Life','Deep Talk',
  'Netflix','TV','Reading','Writing','Chess','Minecraft','Roblox','Fortnite','Valorant','Yoga'
].map(label=>[topicKey(label),label]));
