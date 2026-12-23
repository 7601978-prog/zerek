// Nicknames on a public leaderboard: control characters are removed, crude words are refused.
// Letters that look alike in Latin and Cyrillic and digits used as letters are compared as one.
const LOOK = { a:'а', b:'в', c:'с', e:'е', h:'н', k:'к', m:'м', o:'о', p:'р', t:'т', x:'х', y:'у', i:'і', '0':'о', '3':'з', '4':'ч', '6':'б', '@':'а', 'ё':'е', '1':'і', '!':'і', 'и':'і', 'й':'і' };
const plain = text => String(text).normalize('NFKC').toLowerCase();
const squeeze = text => text.replace(/(.)\1+/gu, '$1');
const cyr = text => squeeze([...plain(text)].map(c => LOOK[c] || c).join(''));
const lat = text => squeeze(plain(text).replace(/[013457@$!]/g, c => ({ 0:'o', 1:'i', 3:'e', 4:'a', 5:'s', 7:'t', '@':'a', $:'s', '!':'i' })[c]));
// Anywhere in the name.
const CYR_PARTS = ['хуй','хуе','хуя','пізд','ебат','ебан','ебуч','заеб','уеб','мудак','мудил','підор','підар','гандон','залуп','шлюх','дроч','жопа','қотақ','котақ','қотак','котак','жәлеп','қаншық','сігеіін','сігіл','шешеңді','амыңды'].map(cyr);
const LAT_PARTS = ['fuck','motherf','bitch','nigger','nigga','faggot','whore','pussy','blowjob','hitler','pizd','huesos','mudak','pidor','pidar','gandon','zalup','shluh','qotaq','kotak','zhalep','jalep'].map(squeeze);
// Only as a separate word or its beginning: inside other words these letters are harmless (Аблязов, Scunthorpe).
const CYR_WORDS = /^(бля|блят\p{L}*|бляд\p{L}*|сука|сукі|сучк\p{L}*|хер|жоп[аыу]?|көт|боқ|ам|сік|секс|порно\p{L}*|гітлер)$/u;
const LAT_WORDS = /^(cunt\w*|dick|cock|shit\w*|porn\w*|sex|nazi|penis|suka|blya\w*|xui|xuy|ebal\w*|eban\w*)$/;
export function crudeName(name) {
  const joined = [cyr(name), lat(name)].map(x => x.replace(/[^\p{L}]/gu, ''));
  if (CYR_PARTS.some(w => joined[0].includes(w)) || LAT_PARTS.some(w => joined[1].includes(w))) return true;
  const words = String(name).split(/[^\p{L}\p{N}@$!]+/u).filter(Boolean);
  if (/^(hui|huy)$/.test(joined[1])) return true; // as a part of a full name it is an ordinary name
  return words.concat(joined[0], joined[1]).some(w => CYR_WORDS.test(cyr(w)) || LAT_WORDS.test(lat(w)));
}
export const cleanName = x => String(x || '').replace(/[\u0000-\u001f\u007f<>\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
