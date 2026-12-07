import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { translate } from '../src/ui-language.mjs';

const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
const landing = readFileSync(new URL('../src/landing-page.jsx', import.meta.url), 'utf8');

test('#696: public landing preserves signed-out boundary and Google credential wiring', () => {
  assert.match(main, /if\(auth\.status!=='authenticated'\)return<><SignedOutScreen/);
  const block = main.slice(main.indexOf('function SignedOutScreen('), main.indexOf('function SidebarBadge('));
  assert.ok(block.includes('<GoogleSignIn clientId={clientId} loginHint={loginHint} allowAutoRestore={allowAutoRestore} onCredential={onCredential}'));
  assert.ok(block.includes("disabled={authStatus==='authenticating'}"));
  assert.match(block, /<LandingPage signIn=\{<div[^>]*>\s*<div[^>]*>\{signIn\}/);
  assert.match(block, /t\('authOr'\)/);
  assert.match(block, /emailEnabled&&<>[\s\S]*?<EmailSignIn/);
  assert.ok(block.includes('onAuthenticated={()=>onCredential(COOKIE_SESSION_BEARER,true)}'));
  assert.ok(block.includes('<EnvironmentMarker environment={environment}/>'));
  assert.ok(main.includes('onCredential={handleCredential} environment={environment}'));
  assert.ok(main.includes('<ApplicationHeader email={auth.email}'));
});

test('approved JSCC login uses one real authentication control in a responsive dark shell',()=>{assert.match(landing,/data-testid="public-landing"/);assert.match(landing,/data-testid="landing-signin"/);assert.equal((landing.match(/\{signIn\}/g)||[]).length,1);assert.ok(landing.includes('{environmentMarker}'));assert.match(landing,/role="alert"/);assert.match(landing,/role="status"/);assert.match(landing,/aria-busy=/);assert.match(landing,/BrandMark/);assert.match(landing,/BRAND_NAME/);assert.match(landing,/rb-login-illustration/);assert.ok(translate('en','rbExampleOnly').includes('example data'));});
test('landing layout does not access private application data or implement auth',()=>{assert.doesNotMatch(landing,/fetch\(|commandApi\(|localStorage|sessionStorage|\/me\/|\/admin\/|\/applications|google\.accounts/);assert.doesNotMatch(landing,/ATS Score|CV parsing|aplicare automată/);});
test('new login tagline is available in both locales',()=>{assert.equal(translate('ro','rbTagline1'),'Mai putin scroll.');assert.equal(translate('en','rbTagline1'),'Less scrolling.');});
