import {runNativeTool} from './tool-only.mjs';
import procurement from '../procurement-assistant.js';

const operations={
  search_procurement_notices:['search'],
  read_procurement_evidence:['summary','suppliers','logistics','sourcing'],
  prepare_procurement_quote:['enquiry','freightEnquiry','compare'],
  compare_procurement_routes:['routes']
};
const name=process.argv[2];
try {
  if(!Object.hasOwn(operations,name)) throw Error('tool');
  const output=await runNativeTool(name,'按所选项目核对公开采购记录、来源或询价条件。',packet=>{
    if(!operations[name].includes(packet.operation)||!Array.isArray(packet.rows))throw Error('operation');
    return {...procurement.projectReply(packet,packet.rows),operation:packet.operation};
  },3000);
  process.stdout.write(JSON.stringify(output));
} catch { process.exitCode=1; }
