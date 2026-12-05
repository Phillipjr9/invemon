import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToString} from 'react-dom/server';

test('homepage renders without undefined browser hooks',async()=>{
 const result=await build({entryPoints:['src/pages/HomePage.tsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',define:{'import.meta.env.BASE_URL':JSON.stringify('/')},external:['react','react-dom'],plugins:[{name:'ignore-styles',setup(builder){builder.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const module={exports:{}};
 new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
 const html=renderToString(React.createElement(module.exports.default,{onSignup(){},onLogin(){},onExplore(){},onSupport(){}}));
 assert.match(html,/Build wealth/);
});

test('admin password prompts remain visible to limited staff but not Super Admin',async()=>{
 const result=await build({entryPoints:['src/components/AdminPasswordGate.tsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',external:['react']});
 const module={exports:{}};
 new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
 const {default:Gate,SuperAdminContext}=module.exports;
 const render=value=>renderToString(React.createElement(SuperAdminContext.Provider,{value},React.createElement(Gate,null,React.createElement('input',{type:'password'}))));
 assert.match(render(false),/password/);assert.doesNotMatch(render(true),/password/);
 const required=renderToString(React.createElement(SuperAdminContext.Provider,{value:true},React.createElement(Gate,{required:true},React.createElement('input',{type:'password'}))));assert.match(required,/password/);
});

test('homepage navigation background follows the page theme without a tinted overlay',async()=>{
 const {readFile}=await import('node:fs/promises');
 const css=await readFile('src/pages/home.css','utf8');
 const nav=css.match(/\.iv-nav\{position:sticky;[^}]+\}/)?.[0];
 const scrolled=css.match(/\.iv-nav\.is-scrolled\{[^}]+\}/)?.[0];
 assert.ok(nav);assert.match(nav,/background:var\(--iv-paper\)/);
 assert.doesNotMatch(nav,/backdrop-filter:\s*blur/);
 assert.ok(scrolled);assert.doesNotMatch(scrolled,/background\s*:/);
});
