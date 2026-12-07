import React from 'react';
export const BRAND_NAME='JSCC';
export function BrandMark({className='h-7 w-8'}){return <svg aria-hidden="true" viewBox="0 0 64 58" className={className}><rect width="64" height="14" rx="7" fill="#3B82F6"/><rect y="22" width="46" height="14" rx="7" fill="#60A5FA"/><rect y="44" width="28" height="14" rx="7" fill="#93C5FD"/><circle cx="44" cy="51" r="8" fill="#FACC15"/></svg>;}
export function Brand({className=''}){return <span className={'flex shrink-0 items-center gap-2 font-display font-semibold '+className}><BrandMark/>{BRAND_NAME}</span>;}
