/** Exercise the same group expander / compact selector used by staff. */
export async function selectAdminTool(page,name){
 // These operational tests do not exercise optional tags. Reject them as a
 // visitor would so the first-visit privacy panel cannot obscure navigation.
 const privacy=page.getByRole('region',{name:'Optional tag preferences'});
 if(await privacy.isVisible())await privacy.getByRole('button',{name:'Reject optional tags'}).click();
 const selector=page.getByLabel('Choose administration workspace',{exact:true});
 if(await selector.isVisible()){
  const value=await selector.locator('option').evaluateAll((options,title)=>options.find(o=>o.textContent===title)?.value,name);
  if(!value)throw new Error(`Unavailable Admin workspace: ${name}`);
  await selector.selectOption(value);return;
 }
 const nav=page.getByRole('navigation',{name:'Administration',exact:true});
 const tool=nav.getByRole('button',{name,exact:true,includeHidden:true});await tool.waitFor({state:'attached'});
 if(!await tool.isVisible())await tool.locator('xpath=ancestor::*[@role="group"]').locator('.admin-group-toggle').click();
 await tool.click();
}
