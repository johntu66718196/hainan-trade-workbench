import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runNativeTool } from './tool-only.mjs';

// The executable and the worker path come from the service installation.
// Only the public name travels over stdin. The worker owns search and source checks.
const worker = fileURLToPath(new URL('../company_tool.py', import.meta.url));
function lookup({ company }) {
  if (typeof company !== 'string' || !company.trim() || company.length > 90) throw Error('company');
  return new Promise((resolve, reject) => {
    const child = execFile(process.env.HAINAN_COMPANY_PYTHON, ['-B', '-X', 'utf8', worker], {
      timeout: 48000, maxBuffer: 128 * 1024, windowsHide: true, encoding: 'utf8',
    }, (error, stdout) => {
      if (error?.code === 47) process.exitCode = 47;
      if (error) return reject(Error('lookup'));
      try { resolve({ profile: JSON.parse(stdout) }); }
      catch { reject(Error('result')); }
    });
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify({ company }));
  });
}

try {
  const result = await runNativeTool('lookup_public_company', '检索企业简称或全称，读取公开网页，按企业列出有出处的结果。', lookup, 50000);
  process.stdout.write(JSON.stringify(result));
} catch {
  process.exitCode ||= 1;
}
