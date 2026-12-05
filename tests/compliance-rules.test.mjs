import test from 'node:test';
import assert from 'node:assert/strict';
import { nations, propertyTypes, requirements, makeReport, validateProfile } from '../compliance-rules.mjs';

for(const nation of Object.keys(nations))test(`${nation}: all supported property and appliance combinations`,()=>{
  for(const type of Object.keys(propertyTypes))for(const gas of ['yes','no','unknown'])for(const solidFuel of ['yes','no','unknown']){
    const profile={nation,type,gas,solidFuel};const items=requirements(profile);
    assert(items.some(i=>i.id==='fire'));assert(items.some(i=>i.id==='electrical'));
    assert.equal(items.some(i=>i.id==='gas'),gas!=='no');
    assert.equal(items.some(i=>i.id==='co'),gas!=='no'||solidFuel!=='no');
    assert.equal(items.some(i=>i.id==='licence'),nation==='scotland');
    assert.equal(items.some(i=>i.id==='tourism'),nation==='ni');
    assert.equal(new Set(items.map(i=>i.id)).size,items.length);
    for(const item of items)assert.match(item.source,/^https:\/\//);
    for(const [answer,status] of [['yes','Reported held'],['no','Evidence gap'],['unknown','Needs confirmation']]){
      const result=makeReport(profile,Object.fromEntries(items.map(i=>[i.id,answer])));
      assert(result.items.every(i=>i.status===status));
    }
  }
});
test('unsupported, inherited and incomplete profiles fail closed',()=>{
  for(const p of [null,{}, {nation:'ireland'}, {nation:'constructor',type:'entire',gas:'yes',solidFuel:'no'}])assert.equal(validateProfile(p),false);
  assert.throws(()=>requirements({nation:'ireland'}));
  const p={nation:'england',type:'flat',gas:'unknown',solidFuel:'no'};
  assert.throws(()=>makeReport(p,{}));assert.throws(()=>makeReport(p,null));
});
test('server report generation ignores client findings and extra fields',()=>{
  const p={nation:'scotland',type:'room',gas:'no',solidFuel:'no',userId:'someone-else'};
  const answers=Object.fromEntries(requirements(p).map(i=>[i.id,'no']));
  const result=makeReport(p,{...answers,extra:'yes'});
  assert(!('userId' in result.profile));assert(!('extra' in result.answers));
  assert(result.items.every(i=>i.status==='Evidence gap'));
});
test('flat escape routes get specific advice; other types do not assume shared areas',()=>{
  const p={nation:'wales',type:'flat',gas:'no',solidFuel:'no'};
  assert.match(requirements(p)[0].action,/shared areas/);
  assert.doesNotMatch(requirements({...p,type:'entire'})[0].action,/shared areas/);
});

test('audit details produce optional review prompts and sort only supplied renewal dates',()=>{
  const profile={nation:'england',type:'entire',gas:'no',solidFuel:'no'};
  const answers=Object.fromEntries(requirements(profile).map(item=>[item.id,'yes']));
  const report=makeReport(profile,answers,{
    propertyName:'  Harbour View  ',features:{privateWater:true,cameras:true,oil:false,staff:'true',other:true},
    dates:{fire:'2027-12-31',insurance:'2027-01-01',electrical:'',unknown:'2027-01-02'}
  });
  assert.equal(report.review.propertyName,'Harbour View');
  assert.deepEqual(report.review.features.map(feature=>feature.key),['privateWater','cameras']);
  assert.deepEqual(report.review.renewals.map(renewal=>[renewal.key,renewal.dueDate]),[['insurance','2027-01-01'],['fire','2027-12-31']]);
  assert.deepEqual(makeReport(profile,answers).review,{propertyName:'',features:[],renewals:[]});
  assert.throws(()=>makeReport(profile,answers,{dates:{fire:'2027-02-29'}}),/valid date/);
  assert.throws(()=>makeReport(profile,answers,{propertyName:'a'.repeat(121)}),/120 characters/);
});
