import {useEffect,useId,useRef} from 'react';
import {Icon} from './icons';

export function Dialog({title,children,onClose,className = ''}) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-labelledby={titleId} className={`dialog ${className}`} onCancel={event=>{event.preventDefault();onClose();}} onClick={event=>{if(event.target===event.currentTarget) onClose();}}><div className="dialog-inner"><div className="dialog-heading"><h2 id={titleId}>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><Icon name="close" size={18}/></button></div>{children}</div></dialog>;
}
