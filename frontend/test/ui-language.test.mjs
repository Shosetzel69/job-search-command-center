import test from 'node:test';
import assert from 'node:assert/strict';
import {LANGUAGE_KEY,readLanguage,saveLanguage,translate,messages,triageGesture} from '../src/ui-language.mjs';
test('English is the default and explicit language persists',()=>{
 const values=new Map();
 const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
 assert.equal(readLanguage(storage),'en');assert.equal(saveLanguage(storage,'ro'),'ro');assert.equal(values.get(LANGUAGE_KEY),'ro');assert.equal(readLanguage(storage),'ro');
 assert.equal(saveLanguage(storage,'invalid'),'en');assert.equal(readLanguage(storage),'en');
 assert.equal(readLanguage({getItem(){throw Error('disabled')}}),'en');
});
test('dictionary has both languages and fallback is deterministic',()=>{
 for(const key of Object.keys(messages)){assert.ok(translate('en',key));assert.ok(translate('ro',key));assert.equal(translate('invalid',key),translate('en',key));}
 assert.equal(translate('en','jobs'),'Jobs');assert.equal(translate('ro','jobs'),'Joburi');assert.equal(translate('ro','missing'),'—');
});
test('gesture classification rejects short and diagonal gestures',()=>{
 assert.equal(triageGesture(100,10),'review');assert.equal(triageGesture(-100,10),'archive');assert.equal(triageGesture(10,-100),'details');assert.equal(triageGesture(20,0),null);assert.equal(triageGesture(100,100),null);assert.equal(triageGesture(0,100),null);
});
