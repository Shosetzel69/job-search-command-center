import {readFileSync} from 'node:fs';
import {collectPeriodic} from './periodic.mjs';
try{
 if(process.argv.length!==3)throw Error();
 const raw=readFileSync(process.argv[2]);if(raw.length>2*1024*1024)throw Error();
 process.stdout.write(JSON.stringify(collectPeriodic(JSON.parse(raw.toString('utf8'))),null,2)+'\n');
}catch{process.stderr.write('PLATFORM_SANITY_PERIODIC_INPUT_REJECTED\n');process.exitCode=2;}
