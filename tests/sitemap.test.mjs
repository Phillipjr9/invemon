import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {XMLParser,XMLValidator} from 'fast-xml-parser';

test('sitemap lists only public, canonical, fragment-free URLs',()=>{
 const xml=readFileSync(new URL('../public/sitemap.xml',import.meta.url),'utf8');
 assert.equal(XMLValidator.validate(xml),true);
 const parsed=new XMLParser({ignoreAttributes:false}).parse(xml);
 assert.equal(parsed.urlset['@_xmlns'],'http://www.sitemaps.org/schemas/sitemap/0.9');
 const urls=[parsed.urlset.url].flat().map(item=>item.loc);
 assert.deepEqual(urls,['https://www.invemon.com/']);
 for(const value of urls){const url=new URL(value);assert.equal(url.origin,'https://www.invemon.com');assert.equal(url.hash,'');assert.equal(url.search,'');}
 const robots=readFileSync(new URL('../public/robots.txt',import.meta.url),'utf8');
 assert.match(robots,/^Sitemap: https:\/\/www\.invemon\.com\/sitemap\.xml$/m);
 assert.match(robots,/^Disallow: \/api\/$/m);
});
