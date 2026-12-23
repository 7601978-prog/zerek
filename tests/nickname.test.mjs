import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, crudeName } from '../functions/api/nickname.js';
test('ordinary names pass, also those that contain a suspicious piece',()=>{
 for(const name of ['Асел','Айдос','Аблязов','Махмұд','Мұхаммед','Амина','Аманат','Херсон','Scunthorpe','Dickson','Боқтыбай','Көтібар','Мудрый','Гейдар','Essex','Батыр 007','Хуан','Hui Min','Небеса','Гербера','Учебник','Требуется','Zerek_1'])
  assert.equal(crudeName(name),false,name);
});
test('crude words are refused in three languages, with look-alike letters, spaces and repeats',()=>{
 for(const name of ['х у й','xyй','п1зда','СУКА 12','fuuuck','f u c k','sh1t','қотақ','kotakbas','жәлеп','мудак','porno'])assert.equal(crudeName(name),true,name);
});
test('invisible characters cannot hide a name',()=>{
 assert.equal(cleanName('  <b>А\u200bсел\u202e </b> '),'bАсел /b');
 assert.equal(cleanName('\u200b\u2060'),'');
 assert.equal(cleanName('х'.repeat(40)).length,20);
});
