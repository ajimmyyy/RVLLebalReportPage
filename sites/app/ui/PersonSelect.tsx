import {createElement} from 'react';
import type {SelectHTMLAttributes} from 'react';
import type {AssignmentCounts,Person} from './model';

const categories=[
  ['active','標註','🔵'],
  ['returned','退回','🟠'],
  ['done','完成','🟢'],
] as const;
const customizable=CSS.supports('appearance','base-select')&&CSS.supports('selector(::picker(select))');

type Props=SelectHTMLAttributes<HTMLSelectElement>&{
  people:Person[];
  counts:Map<string,AssignmentCounts>;
  current?:string|null;
  filter?:boolean;
};

export function PersonSelect({people,counts,current,filter,className='',...props}:Props){
  const options=people.filter(person=>person.id===current||(!person.is_administrator&&(filter||person.enabled)));
  return <select {...props} className={`person-select ${className}`}>
    {customizable&&<button type="button">{createElement('selectedcontent')}</button>}
    <option value="">{filter?'所有標註人員':'選擇標註人員'}</option>
    {options.map(person=>{
      const name=person.name+(filter?'':person.is_administrator?'（原指派）':person.enabled?'':'（停用）');
      const workload=counts.get(person.id);
      const idle=!filter&&person.enabled&&!person.is_administrator&&!workload?.active&&!workload?.returned;
      return <option key={person.id} value={person.id}>
        {name}
        {customizable
          ? <span className="person-counts">
            {idle&&<span className="person-count idle">空閒</span>}
            {categories.map(([category,label])=>
              <span key={category} className={'person-count '+category}>{label} {workload?.[category]??0}</span>
            )}
          </span>
          : (idle?'  【空閒】':'')+categories.map(([category,label,color])=>`  ${color}${label} ${workload?.[category]??0}`).join('')}
      </option>;
    })}
  </select>;
}
