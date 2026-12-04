import {Dialog} from './dialog';
import {Icon} from './icons';
import './demo.css';

const icons = {
  'family-restaurant':'kitchen', 'bar-restaurant':'serve', 'juice-bar':'leaf', cafe:'receipt', 'mint-market':'stores',
};

export function DemoPicker({templates,current,pending,error,onChoose,onClose}) {
  return <Dialog title="Choose a restaurant type" className="demo-picker" onClose={()=>{if (!pending) onClose();}}>
    <p className="demo-picker-copy">Select a restaurant type to open its demo with a sample menu, recipes, ingredient stock, kitchen orders, and sales.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!templates && !error && <p className="demo-picker-status" role="status">Loading restaurant types…</p>}
    {pending && <p className="demo-picker-status" role="status">Opening {templates?.find(item=>item.id===pending)?.businessName || 'demo restaurant'}…</p>}
    {templates && <div className="demo-templates">
      {templates.map(template=>{
        const active = template.id === current;
        return <button type="button" className={`demo-template ${active?'current':''}`} key={template.id} disabled={!!pending || active} onClick={()=>onChoose(template.id)}>
          <span className="demo-template-icon"><Icon name={icons[template.id] || 'stores'} size={20}/></span>
          <span className="demo-template-label"><strong>{template.name}</strong><span>{template.description}</span></span>
          {active ? <span className="badge good">Current</span> : <Icon name="right" size={16}/>}
        </button>;
      })}
    </div>}
  </Dialog>;
}
