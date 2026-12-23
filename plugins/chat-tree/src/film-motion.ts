import { layoutTreeCanvas, type TreeCanvasLayoutNode, type TreeCanvasSize, type TreeCanvasRect } from "./tree-canvas-layout.js";

type Node = { nodeId: string; parentNodeId: string | null };
export function filmTreeMotion(nodes: readonly Node[], visibleIds: readonly string[], sizes: ReadonlyMap<string,TreeCanvasSize>, fromIds: readonly string[], progress: number) {
  const p=Math.max(0,Math.min(1,progress));
  const at=(ids:readonly string[])=>{
    const idsSet=new Set(ids);
    const branch=(n:Node):TreeCanvasLayoutNode=>({id:n.nodeId,children:nodes.filter(c=>c.parentNodeId===n.nodeId&&idsSet.has(c.nodeId)).map(branch)});
    return layoutTreeCanvas(nodes.filter(n=>idsSet.has(n.nodeId)&&(!n.parentNodeId||!idsSet.has(n.parentNodeId))).map(branch),sizes);
  };
  const before=at(fromIds),after=at(visibleIds),mix=(a:number,b:number)=>a+(b-a)*p;
  const rects=new Map<string,TreeCanvasRect>();
  for(const [id,to] of after.nodes){const from=before.nodes.get(id)??{...to,x:to.x-(after.width-before.width)/2,y:to.y+16};rects.set(id,{...to,x:mix(from.x,to.x),y:mix(from.y,to.y)});}
  return {nodes:rects,width:mix(before.width,after.width),height:mix(before.height,after.height)};
}
