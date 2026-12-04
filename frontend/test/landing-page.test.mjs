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

test('#696: one shared responsive public page, sign-in before features on mobile', () => {
  assert.match(landing, /data-testid="public-landing"/);
  assert.match(landing, /xl:grid-cols-/);
  assert.match(landing, /xl:grid-cols-3/);
  assert.match(landing, /function Logo\(/);
  assert.ok(landing.indexOf('data-testid="landing-signin"') < landing.indexOf('features.map'));
  assert.ok(landing.includes('{signIn}'));
  assert.ok(landing.includes('{environmentMarker}'));
  assert.match(landing, /role="alert"/);
  assert.match(landing, /role="status"/);
  assert.match(landing, /aria-busy=/);
});

test('#696: landing layout does not access private application data or implement auth', () => {
  assert.doesNotMatch(landing, /fetch\(|commandApi\(|localStorage|sessionStorage|\/me\/|\/admin\/|\/applications|google\.accounts/);
  assert.doesNotMatch(landing, /ATS Score|CV parsing|aplicare automată/);
});

test('#696 web mockup: public navigation targets are real and the preview is explicitly illustrative', () => {
  for (const id of ['overview','benefits','security','signin']) {
    assert.ok(landing.includes('href="#'+id+'"'));
    assert.ok(landing.includes('id="'+id+'"'));
  }
  assert.ok(landing.includes("t('landingTitle1')"));
  assert.ok(landing.includes("t('landingTitle2')"));
  assert.ok(translate('en','landingDesktopCaption').includes('Example data · not a live dashboard'));
  assert.ok(landing.includes("t('landingHow')"));
});

test('#696: tablet and mobile follow the compact light reference; desktop keeps the dark reference', () => {
  assert.ok(landing.includes('bg-white text-slate-900 xl:bg-[#071326]'));
  assert.ok(landing.includes("{t('landingMobileTitle1')}<br/>{t('landingMobileTitle2')}"));
  assert.ok(landing.includes("t('landingMobileIntro')"));
  assert.ok(landing.includes('<CompactWorkspacePreview t={t}/>'));
  assert.ok(landing.includes('data-testid="compact-benefits"'));
  for (const key of ['landingCompact1','landingCompact2','landingCompact3','landingCompact4']) { assert.ok(landing.includes(key)); for(const lang of ['en','ro']) assert.notEqual(translate(lang,key),'—'); }
  assert.ok(landing.includes("aria-label={t('landingMobileNav')}"));
  assert.equal((landing.match(/\{signIn\}/g)||[]).length,1);
});

test('#696: desktop uses the supplied approved image, while compact layout remains separate', () => {
  const start = landing.indexOf('function WorkspacePreview({t}){');
  const end = landing.indexOf('export default function LandingPage(', start);
  const preview = landing.slice(start, end);
  assert.ok(landing.includes("import desktopApprovedImage from './assets/jscc-desktop-approved.webp'"));
  assert.ok(preview.includes('src={desktopApprovedImage}'));
  assert.ok(preview.includes('xl:block'));
  assert.ok(preview.includes("t('landingDesktopCaption')") && translate('en','landingDesktopCaption').includes('Analytics shown are illustrative, not currently available.'));
  assert.ok(landing.includes('<CompactWorkspacePreview t={t}/>'));
  const image = readFileSync(new URL('../src/assets/jscc-desktop-approved.webp', import.meta.url));
  assert.equal(image.toString('ascii', 0, 4), 'RIFF');
  assert.equal(image.toString('ascii', 8, 12), 'WEBP');
});
