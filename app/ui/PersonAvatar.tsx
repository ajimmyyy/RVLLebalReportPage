import type {CSSProperties} from 'react';

export function PersonAvatar({id,name}:{id:string|null;name:string}){
  let style:CSSProperties|undefined;
  if(id!==null){
    let hash=0;
    for(const character of id)hash=(Math.imul(hash,31)+character.charCodeAt(0))>>>0;
    const hue=(hash*137.508)%360;
    style={'--avatar-hue':hue} as CSSProperties;
  }
  return <span className={id===null?'avatar':'avatar avatar-assigned'} style={style} aria-hidden="true">{name.slice(-2)}</span>;
}
