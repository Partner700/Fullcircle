export type CityRegion = { id:string; country_code:string; city:string; home_id:string; home_country_code:string; home_city:string; tier:string; state_code?:string; home_state_code?:string };
export const REGION_COUNTRIES = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
const names = new Intl.DisplayNames(['en'], {type:'region'});
export const countryName=(code:string)=>names.of(code)||code;
export const countries=REGION_COUNTRIES.map(code=>({code,name:countryName(code)})).sort((a,b)=>a.name.localeCompare(b.name));
export function cityKey(city:string) { return city.trim().replace(/\s+/g,' ').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase(); }
export function canSwitchCity(tier:string,homeCountry:string,homeCity:string,destinationCountry:string,destinationCity:string) { 
 return (homeCountry===destinationCountry&&cityKey(homeCity)===cityKey(destinationCity))||tier==='international'||(tier==='premium'&&homeCountry===destinationCountry);
}
export function requiredCityTier(homeCountry:string,destinationCountry:string) {return homeCountry===destinationCountry?'premium':'international';}

