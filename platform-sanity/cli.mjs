import {readFileSync} from 'node:fs';
import {registry} from './registry.mjs';
import {createEngine} from './engine.mjs';
import {createGitHubAdapter} from './github.mjs';
try {
 if(process.argv.length!==3)throw Error();
 const raw=readFileSync(process.argv[2]);if(raw.length>2*1024*1024)throw Error();
 const {github,...input}=JSON.parse(raw.toString('utf8')),engine=createEngine(registry);
 if(github){if(github.evaluated_at!==input.evaluated_at)throw Error();input.evidence=[...input.evidence,...createGitHubAdapter(engine).adapt(input.targets,github)];}
 process.stdout.write(JSON.stringify(engine.evaluate(input),null,2)+'\n');
}catch{process.stderr.write('PLATFORM_SANITY_INPUT_REJECTED\n');process.exitCode=2;}
