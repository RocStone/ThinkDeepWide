import {describe,it,expect} from 'vitest';
import {filmTreeMotion} from './film-motion.js';
describe('影片新增分支的连续布局',()=>{
 const nodes=[{nodeId:'root',parentNodeId:null},{nodeId:'a',parentNodeId:'root'},{nodeId:'b',parentNodeId:'root'}];
 const sizes=new Map(nodes.map(n=>[n.nodeId,{width:230,height:170}]));
 it('开始时旧节点和取景与前一画面相同，结束时完全进入新布局',()=>{
  const old=filmTreeMotion(nodes,['root','a'],sizes,['root','a'],1);
  const start=filmTreeMotion(nodes,['root','a','b'],sizes,['root','a'],0);
  const end=filmTreeMotion(nodes,['root','a','b'],sizes,['root','a'],1);
  for(const id of ['root','a'])expect(start.nodes.get(id)).toEqual(old.nodes.get(id));
  expect(start.width).toBe(old.width);expect(start.height).toBe(old.height);
  expect(end.width).toBeGreaterThan(start.width);
  const settled=filmTreeMotion(nodes,['root','a','b'],sizes,['root','a','b'],1);
  expect(end).toEqual(settled);
 });
 it('任意顺序求帧仍确定，取景和卡片位置不跳变',()=>{
  const at=(p:number)=>filmTreeMotion(nodes,['root','a','b'],sizes,['root','a'],p);
  const middle=at(.5);at(1);at(0);expect(at(.5)).toEqual(middle);
  for(let i=1;i<=60;i++){const a=at((i-1)/60),b=at(i/60);expect(Math.abs(b.width-a.width)).toBeLessThan(6);expect(Math.abs(b.nodes.get('root')!.x-a.nodes.get('root')!.x)).toBeLessThan(3);}
 });
});
