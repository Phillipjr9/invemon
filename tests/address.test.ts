import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addressFromGoogle} from '../src/utils/address';
test('Google address components populate editable text without storing provider identifiers',()=>{
 const part=(type:string,longText:string)=>({types:[type],longText});
 const value=addressFromGoogle([part('street_number','123'),part('route','Test Street'),part('locality','Newark'),part('administrative_area_level_1','New Jersey'),part('postal_code','07102'),part('country','United States')]);
 assert.deepEqual(value,{line1:'123 Test Street',line2:'',city:'Newark',region:'New Jersey',postalCode:'07102',country:'United States'});
 assert.equal(addressFromGoogle([part('postal_town','London')]).city,'London');
 assert.equal(addressFromGoogle([]).line1,'');
});
