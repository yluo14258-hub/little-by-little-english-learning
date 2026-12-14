import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
const violations=[];
async function scan(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const path=join(dir,entry.name);if(entry.isDirectory())await scan(path);else if(/\.(tsx?|jsx?)$/.test(path)){const source=await readFile(path,'utf8');if(/speechSynthesis|SpeechSynthesisUtterance|\bnew\s+Audio\s*\(|<audio\b|\bgetVoices\s*\(/.test(source)&&!path.startsWith('lib/audio/adapters/'))violations.push(path);}}}
await Promise.all(['app','components','hooks','lib'].map(scan));
if(violations.length){console.error('Audio implementation outside adapters:',violations);process.exitCode=1}else console.log('Audio boundary passed: all low-level playback stays in adapters.');
