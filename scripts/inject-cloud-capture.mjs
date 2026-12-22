import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || '_site');
const linksDir = path.join(root, 'apps', 'links');
const htmlPath = path.join(linksDir, 'index.html');
const swPath = path.join(linksDir, 'sw.js');
const clientSource = path.resolve(scriptDir, '..', 'cloud-capture-client.js');
const clientTarget = path.join(linksDir, 'cloud-capture-client.js');

if (!fs.existsSync(htmlPath) || !fs.existsSync(clientSource)) {
  throw new Error('O index do BuzzLinks ou o cliente Playwright não foi encontrado.');
}

let html = fs.readFileSync(htmlPath, 'utf8');
const marker = 'BUZZLINKS_CLOUD_PLAYWRIGHT_BRIDGE_V1';
const bridgeBlock = [
  '    // ' + marker,
  '    function getCloudCaptureCandidates(){',
  "      return links.filter(item=>!item.cover&&item.coverSource!=='none'&&isSafeUrl(item.url)&&screenshotAllowedFor(item.url)&&!containsRestrictedSearchTopic(String(item.title||'')+' '+String(item.url||'')))",
  "        .map(item=>({id:String(item.id),title:String(item.title||'Link').slice(0,180),url:String(item.url)}));",
  '    }',
  '    async function applyCloudCapturedCover(id,dataUrl){',
  '      const current=links.find(item=>String(item.id)===String(id));',
  '      if(!current)return true;',
  '      if(current.cover)return true;',
  "      if(typeof dataUrl!=='string'||!/^data:image\\/jpeg;base64,[a-z0-9+/=]+$/i.test(dataUrl))return false;",
  "      const updated=normalizeRecord({...current,cover:dataUrl,coverSource:'auto',coverKind:'screenshot',coverService:'cloudflare-pw',coverResolverVersion:0,updatedAt:Date.now()});",
  '      await saveRecord(updated);',
  '      links=links.map(item=>String(item.id)===String(id)?updated:item);',
  '      refresh();',
  '      updateVisibleBookmarkCover(updated);',
  '      return true;',
  '    }'
].join('\n');

if (!html.includes(marker)) {
  const bridgeAnchor = '    window.BuzzLinksBridge={';
  if (!html.includes(bridgeAnchor)) throw new Error('A ponte BuzzLinksBridge não foi encontrada; a publicação foi interrompida.');
  html = html.replace(bridgeAnchor, bridgeBlock + '\n' + bridgeAnchor);
  const bridgeEnd = 'getBackupState,validateBackupState,importBackupState,mergeBackupState};';
  if (!html.includes(bridgeEnd)) throw new Error('O formato da ponte mudou; a publicação foi interrompida.');
  html = html.replace(bridgeEnd, 'getBackupState,validateBackupState,importBackupState,mergeBackupState,getCloudCaptureCandidates,applyCloudCapturedCover};');
}

html = html.replace(
  'porn|porno|pornografia|xxx|onlyfans',
  'porn|porno|pornografia|xxx|onlyfans|sexy|nude|naked|hentai|erotic|sexual|nsfw|adult|explicit|18\\+'
);

const scriptTag = '<script src="./cloud-capture-client.js?v=1.0.0"></script>';
if (!html.includes('cloud-capture-client.js')) {
  if (!html.includes('</body>')) throw new Error('Não foi encontrado o fechamento do body.');
  html = html.replace('</body>', '  ' + scriptTag + '\n</body>');
}
fs.writeFileSync(htmlPath, html, 'utf8');
fs.copyFileSync(clientSource, clientTarget);

if (fs.existsSync(swPath)) {
  let sw = fs.readFileSync(swPath, 'utf8');
  sw = sw.replace("buzzlinks-v13-0-fast-import", "buzzlinks-v14-0-cloud-playwright");
  if (!sw.includes('"./cloud-capture-client.js"')) {
    sw = sw.replace('"./index.html",', '"./index.html", "./cloud-capture-client.js",');
  }
  fs.writeFileSync(swPath, sw, 'utf8');
}

console.log('BuzzLinks Cloud Capture integrado à saída _site.');
