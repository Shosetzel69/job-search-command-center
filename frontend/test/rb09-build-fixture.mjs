import {build} from 'vite';
import {resolve} from 'node:path';
if(!process.argv[2])throw Error('Explicit isolated fixture output directory required');
await build({build:{outDir:resolve(process.argv[2]),emptyOutDir:true,rollupOptions:{input:resolve('test/rb09-browser.html')}}});
