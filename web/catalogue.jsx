import {useEffect,useState} from 'react';
import {Dialog} from './dialog';
import {stockLevel} from './data';

function moneyInput(value) {return value == null ? '' : (value/100).toFixed(2);}
const units = ['pcs','kg','g','l','ml','portion','pack','bottle'];
const typeLabels = {product:'Stocked product',service:'Service',recipe:'Menu item (recipe)'};
const blankLine = () => ({key:crypto.randomUUID(),ingredientId:'',qty:''});

function RecipeEditor({lines,setLines,ingredients,money,Icon}) {
  const update=(index,key,value)=>setLines(lines.map((line,position)=>position===index?{...line,[key]:value}:line));
  const cost=lines.reduce((sum,line)=>{const item=ingredients.find(entry=>String(entry.id)===String(line.ingredientId));return sum+(item?Math.round((item.cost||0)*Number(line.qty||0)):0);},0);
  return <fieldset className="recipe-editor"><legend>Recipe · ingredients used for one portion</legend>
    {!ingredients.length && <p className="notice">Add stocked products marked as ingredients (for example rice in kg) before building a recipe.</p>}
    {lines.map((line,index)=>{const item=ingredients.find(entry=>String(entry.id)===String(line.ingredientId));return <div className="recipe-line" key={line.key}>
      <label>Ingredient {index+1}<select value={line.ingredientId} onChange={event=>update(index,'ingredientId',event.target.value)}><option value="">Select ingredient</option>{ingredients.map(entry=><option key={entry.id} value={entry.id}>{entry.name} ({entry.stock} {entry.unit} on hand)</option>)}</select></label>
      <label>Quantity{item?` (${item.unit})`:''}<input type="number" min="0.001" step="0.001" value={line.qty} onChange={event=>update(index,'qty',event.target.value)}/></label>
      <button type="button" className="icon-button" aria-label={`Remove ingredient ${index+1}`} onClick={()=>setLines(lines.filter((_,position)=>position!==index))}><Icon name="close" size={16}/></button>
    </div>;})}
    <div className="recipe-footer"><button type="button" className="button secondary" disabled={lines.length>=50} onClick={()=>setLines([...lines,blankLine()])}><Icon name="plus" size={16}/> Add ingredient</button><span>Ingredient cost per portion: <strong>{money(cost)}</strong></span></div>
  </fieldset>;
}

export function Catalogue({section,store,storeId,api,Icon,money,toast,session}) {
  const inventory = section === 'inventory';
  const mayEdit = ['owner','admin','manager'].includes(session.user.role);
  const mayAdjust = ['owner','admin','manager','inventory'].includes(session.user.role);
  const otherStores = session.stores.filter(item=>item.id!==storeId && item.active!==false);
  const [state,setState]=useState({products:[],movements:[],loading:true,error:''});
  const [revision,setRevision]=useState(0);
  const [selectedTab,setTab]=useState(null);
  const tab=selectedTab || 'stock';
  const [filter,setFilter]=useState('all');
  const [query,setQuery]=useState('');
  const [modal,setModal]=useState(null);
  const [saving,setSaving]=useState(false);
  const [failure,setFailure]=useState('');
  const [formType,setFormType]=useState('product');
  const [recipeLines,setRecipeLines]=useState([]);
  const recipesAllowed=session.business.features?.recipes!==false;
  const ingredients=state.products.filter(product=>product.type==='product'&&product.ingredient);
  useEffect(()=>{
    const controller = new AbortController();
    const suffix = `?storeId=${encodeURIComponent(storeId)}`;
    const options = {signal:controller.signal};
    Promise.all([api('products'+suffix,options),inventory?api('inventory'+suffix,options):[]]).then(([products,movements])=>{if(!controller.signal.aborted)setState({products,movements,loading:false,error:''});}).catch(error=>{if(!controller.signal.aborted)setState({products:[],movements:[],loading:false,error:error.message});});
    return()=>controller.abort();
  },[api,inventory,revision,storeId]);
  const products=state.products.filter(item=>(!inventory||item.type==='product') && (filter==='all'||(filter==='low'&&item.stock<=item.lowStock&&item.type==='product')||stockLevel(item)===filter) && [item.name,item.sku,item.barcode,item.category].some(value=>String(value||'').toLowerCase().includes(query.toLowerCase())));
  const movements=state.movements.filter(item=>[item.productName,item.reason].some(value=>String(value||'').toLowerCase().includes(query.toLowerCase())));
  const stockCount=state.products.filter(item=>item.type==='product'&&item.active!==false).length;
  const lowCount=state.products.filter(item=>item.type==='product'&&item.active!==false&&item.stock<=item.lowStock).length;
  const open=(type,item)=>{
    setFailure('');setModal({type,item});
    if(type==='product'){setFormType(item?.type||'product');setRecipeLines(item?.recipe?.length?item.recipe.map(line=>({key:crypto.randomUUID(),ingredientId:String(line.ingredientId),qty:String(line.qty)})):[blankLine()]);}
  };
  const reload=()=>setRevision(value=>value+1);
  async function submit(event) {
    event.preventDefault();if(saving)return;
    setFailure('');setSaving(true);
    const form=new FormData(event.currentTarget);
    const get=key=>String(form.get(key)||'').trim();
    const id=modal.item?.id;
    try {
      if(modal.type!=='product') {
        const product=state.products.find(item=>String(item.id)===get('productId'));
        if (!product) throw new Error('Select a product.');
        const count = modal.type==='count';
        const quantity=(Math.round(Number(get('quantity'))*1000) - (count ? Math.round(product.stock*1000) : 0))/1000;
        const fields={productId:product.id,quantity,reason:get('reason')};
        if (!quantity) throw new Error(count ? 'The count matches the recorded stock.' : 'Enter a non-zero quantity.');
        if (modal.type==='transfer') {
          await api('inventory/transfers',{method:'POST',body:{...fields,fromStoreId:storeId,toStoreId:Number(get('toStoreId'))}});
        } else {
          await api('inventory',{method:'POST',body:{...fields,storeId,...(count&&{expectedStock:product.stock})}});
        }
      } else {
        const type=get('type') || modal.item?.type;
        const body={name:get('name'),sku:get('sku'),barcode:get('barcode') || null,category:get('category') || 'Uncategorized',type,price:Math.round(Number(get('price'))*100),cost:Math.round(Number(get('cost'))*100),taxBps:Math.round(Number(get('tax'))*100),lowStock:Number(get('lowStock')),active:form.has('active'),storeId,
          unit:get('unit')||'pcs',ingredient:type==='product'&&form.has('ingredient'),kitchen:form.has('kitchen')};
        if(type==='recipe'&&recipesAllowed){
          const recipe=recipeLines.filter(line=>line.ingredientId||line.qty);
          if(recipe.some(line=>!line.ingredientId||!(Number(line.qty)>0))) throw new Error('Choose an ingredient and a quantity for each recipe line.');
          body.recipe=recipe.map(line=>({ingredientId:Number(line.ingredientId),qty:Number(line.qty)}));
        }
        await api(id ? `products/${id}` : 'products',{method:id?'PATCH':'POST',body});
      }
      toast({adjust:'Stock adjustment recorded',count:'Stock count reconciled',transfer:'Stock transferred',product:id?'Product updated':'Product added'}[modal.type]);setModal(null);reload();
    } catch(error) {setFailure(error.message);} finally{setSaving(false);}
  }
  const item=modal?.item;
  const stockAction=modal && modal.type!=='product';
  const actionLabel={adjust:'Adjust stock',count:'Count stock',transfer:'Transfer stock',product:item?'Edit product':'Add product'}[modal?.type];
  return <><div className="page-intro"><div><h1>{inventory?'Inventory':'Products'}</h1><p>{inventory?`Stock levels and movements at ${store.name}.`:'Manage menu items, recipes, ingredients and services.'}</p></div><div className="intro-actions catalogue-actions">{inventory&&mayAdjust&&<>{otherStores.length>0&&<button className="button secondary" onClick={()=>open('transfer')}>Transfer stock</button>}<button className="button secondary" onClick={()=>open('count')}>Count stock</button></>}{(inventory?mayAdjust:mayEdit)&&<button className="button primary" onClick={()=>open(inventory?'adjust':'product')}><Icon name="plus" size={18}/>{inventory?'Adjust stock':'Add product'}</button>}</div></div>
    {state.error&&<div className="notice danger" role="alert">{state.error}<button className="button secondary" onClick={reload}>Retry</button></div>}
    {inventory&&<div className="inventory-summary"><div className="card"><span>Tracked products</span><strong>{stockCount}</strong></div><div className="card"><span>At or below threshold</span><strong>{lowCount}</strong></div><div className="card"><span>Stock movements</span><strong>{state.movements.length}</strong></div></div>}
    <section className="card table-card"><div className="catalogue-controls">{inventory&&<div className="tab-switch"><button className={`button quiet ${tab==='stock'?'chosen':''}`} aria-pressed={tab==='stock'} onClick={()=>setTab('stock')}>Stock levels</button><button className={`button quiet ${tab==='movements'?'chosen':''}`} aria-pressed={tab==='movements'} onClick={()=>setTab('movements')}>Movements</button></div>}<div className="search-field inline-search"><Icon name="search" size={18}/><input aria-label={tab==='movements'?'Search movements':'Search products'} placeholder={tab==='movements'?'Search movements…':'Search products…'} value={query} onChange={event=>setQuery(event.target.value)}/></div>{tab==='stock'&&<label className="select-control"><Icon name="filter" size={16}/><select aria-label="Filter stock" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All items</option><option value="low">At or below threshold</option><option>In stock</option><option>Out of stock</option>{!inventory&&<option>Service</option>}</select><Icon name="chevron" size={14}/></label>}</div>
    <div key={tab} className="table-wrap" data-inventory-view={selectedTab || undefined}>{tab==='movements'?<table className="data-table"><thead><tr><th>Product</th><th>Change</th><th>Reason</th><th>Date</th></tr></thead><tbody>{movements.map(movement=><tr key={movement.id}><td>{movement.productName}</td><td>{movement.quantity>0?'+':''}{movement.quantity}</td><td>{movement.reason}</td><td>{new Date(movement.createdAt).toLocaleString()}</td></tr>)}</tbody></table>:<table className="data-table"><thead><tr><th>Product</th><th>Category</th><th>{inventory?'Threshold':'Price'}</th><th>On hand</th><th>Status</th>{(inventory?mayAdjust:mayEdit)&&<th><span className="sr-only">Actions</span></th>}</tr></thead><tbody>{products.map(product=>{const status=stockLevel(product);return <tr key={product.id}><td><div className="table-product"><span className="mini-icon"><Icon name={product.type==='service'?'settings':product.type==='recipe'?'kitchen':'package'} size={17}/></span><span><strong>{product.name}</strong><small>{product.sku}{product.ingredient?' · Ingredient':product.type==='recipe'?` · Menu item${product.recipe?.length?` · ${product.recipe.length} ingredients`:''}`:''}</small></span></div></td><td>{product.category || '—'}</td><td>{inventory?product.lowStock:money(product.price)}</td><td>{product.type==='service'?'—':product.type==='recipe'?(product.stock==null?'—':`${product.stock} portions`):`${product.stock}${product.unit&&product.unit!=='pcs'?` ${product.unit}`:''}`}</td><td><span className={`badge ${product.active===false?'neutral':status==='In stock'?'good':status==='Low stock'?'warn':status==='Out of stock'?'danger':'neutral'}`}>{product.active===false?'Inactive':status}</span></td>{(inventory?mayAdjust:mayEdit)&&<td><button className="button quiet" onClick={()=>open(inventory?'adjust':'product',product)}><Icon name={inventory?'plus':'edit'} size={16}/>{inventory?'Adjust':'Edit'}</button></td>}</tr>;})}</tbody></table>}{(tab==='movements'?movements:products).length===0&&<p className="empty">{state.loading?'Loading…':state.error?'Data unavailable.':tab==='movements'?'No stock movements found.':'No products found.'}</p>}</div></section>
    {modal&&<Dialog title={actionLabel} onClose={()=>{if(!saving)setModal(null);}}><form className="stack-form" onSubmit={submit}>
      {stockAction?<><label>Product<select aria-label="Product" name="productId" required defaultValue={item?.id||''}><option value="" disabled>Select a product</option>{state.products.filter(product=>product.type==='product').map(product=><option key={product.id} value={product.id}>{product.name} ({product.stock} on hand)</option>)}</select></label>{modal.type==='transfer'&&<label>Destination store<select aria-label="Destination store" name="toStoreId" required defaultValue=""><option value="" disabled>Select a store</option>{otherStores.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>}<label>{modal.type==='count'?'Counted quantity':modal.type==='transfer'?'Units to transfer':'Quantity change'}<input name="quantity" required type="number" step="0.001" min={modal.type==='adjust'?undefined:modal.type==='transfer'?0.001:0} placeholder={modal.type==='adjust'?'e.g. 10 or -2':undefined} autoFocus/></label><label>Reason<textarea required name="reason" rows="3" maxLength={modal.type==='transfer'?200:250}/></label></>:<><label>Name<input name="name" required maxLength="160" defaultValue={item?.name} autoFocus/></label><div className="two-fields"><label>SKU<input name="sku" required maxLength="64" defaultValue={item?.sku}/></label><label>Barcode<input name="barcode" maxLength="80" defaultValue={item?.barcode}/></label></div><div className="two-fields"><label>Category<input name="category" defaultValue={item?.category} maxLength="100" list="catalogue-categories"/><datalist id="catalogue-categories">{[...new Set(state.products.map(product=>product.category).filter(Boolean))].map(category=><option value={category} key={category}/>)}</datalist></label><label>Type<select name="type" disabled={!!item} value={formType} onChange={event=>setFormType(event.target.value)}>{Object.entries(typeLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label></div>
      {formType==='product'&&<div className="two-fields"><label>Stock unit<select name="unit" defaultValue={item?.unit||'pcs'}>{units.map(unit=><option key={unit}>{unit}</option>)}</select></label><label className="check-label inline-check"><input type="checkbox" name="ingredient" defaultChecked={!!item?.ingredient}/> Kitchen ingredient (hidden from the register)</label></div>}<div className="two-fields"><label>Selling price<input name="price" required type="number" min="0" step="0.01" defaultValue={moneyInput(item?.price)}/></label><label>Unit cost<input name="cost" type="number" min="0" step="0.01" defaultValue={moneyInput(item?.cost)}/></label></div><div className="two-fields"><label>Tax rate (%)<input name="tax" required type="number" min="0" max="100" step="0.01" defaultValue={(item?.taxBps??session.business.taxBps??0)/100}/></label><label>Low-stock threshold<input name="lowStock" required type="number" min="0" step="0.001" defaultValue={item?.lowStock??5}/></label></div>{formType==='recipe'&&(recipesAllowed?<RecipeEditor lines={recipeLines} setLines={setRecipeLines} ingredients={ingredients} money={money} Icon={Icon}/>:<p className="notice">Recipe-based ingredient stock is included in the Growth and Enterprise plans. This menu item will sell without deducting ingredients.</p>)}
      {formType!=='service'&&<label className="check-label"><input type="checkbox" name="kitchen" key={formType} defaultChecked={item?item.kitchen:formType==='recipe'}/> Send to kitchen (print KOT and show on the kitchen display)</label>}
      <label className="check-label"><input type="checkbox" name="active" defaultChecked={item?.active!==false}/> Available for sale</label></>}
      {failure&&<p className="form-error" role="alert">{failure}</p>}<button className="button primary" disabled={saving}>{saving?'Saving…':stockAction?actionLabel:'Save product'}</button></form></Dialog>}
  </>;
}
