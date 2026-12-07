import React from 'react';
import {Brand,BrandMark,BRAND_NAME} from './brand.jsx';
import {translate} from './ui-language.mjs';

function IllustrativeCard({t}){
 return <div className="rb-login-illustration" aria-hidden="true"><div className="rb-login-card-back"/><div className="rb-login-card"><div className="rb-login-example-head"><span>{t('rbExampleCompany')}</span><span className="rb-login-ring">82</span></div><h2>{t('rbExampleRole')}</h2><div className="z-chips"><span>{t('rbExampleLocation')}</span><span>{t('hybrid')}</span></div><div className="rb-login-skeleton"><i/><i/><i/></div><div className="rb-login-example-actions"><i/><i/><i/><i/></div></div><small>{t('rbExampleOnly')}</small></div>;
}
export default function LandingPage({signIn,language,languageSelector,environmentMarker,authError,authStatus}){
 const t=key=>translate(language,key);
 return <div className="rb-login" lang={language}><header className="rb-login-header"><div className="rb-login-brand"><Brand className="text-xl"/>{environmentMarker}</div>{languageSelector}</header>
 <main className="rb-login-main" data-testid="public-landing"><section className="rb-login-column" aria-labelledby="landing-title"><div className="rb-mobile-brand"><BrandMark className="rb-login-mark"/><span>{BRAND_NAME}</span></div>
 <h1 id="landing-title">{t('rbTagline1')}<br/><span>{t('rbTagline2')}</span></h1><p className="rb-login-intro">{t('rbLoginIntro')}</p>
 <section id="signin" className="rb-login-form" aria-label={t('emailSignIn')} aria-busy={authStatus==='authenticating'} data-testid="landing-signin"><div data-testid="landing-google-control">{signIn}</div>{authStatus==='authenticating'&&<p role="status">{t('landingVerifying')}</p>}{authError&&<p role="alert">{authError}</p>}</section>
 </section><IllustrativeCard t={t}/></main><footer className="rb-login-footer">{t('rbLoginPrivate')}</footer></div>;
}
