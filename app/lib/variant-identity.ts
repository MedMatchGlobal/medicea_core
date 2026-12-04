// One rule for "is this the same variant?", used everywhere variants are matched or de-duplicated.
// A variant is identified by: its active ingredients WITH strengths, its form, and (when both are
// known) its route. Product name is NOT part of the variant identity; callers that need a brand
// scope add it themselves via `variantKey(v,{brand:true})`.
// Nothing here infers a missing field: an unknown route is compatible with any route, an unknown
// strength never equals a known one.

type Ing={name?:unknown;strength?:unknown};
export type VariantLike={name?:unknown;product_name?:unknown;form?:unknown;route?:unknown;ingredients?:Ing[]|null;apis?:Ing[]|null};

const base=(v:unknown)=>String(v??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();

export const ingredientKey=(v:unknown)=>base(v).replace(/\b(?:hemi|mono|di|tri|tetra|sesqui)?hydrate\b/g,'').replace(/[^\p{L}\p{N}]/gu,'');
export const strengthKey=(v:unknown)=>base(v).replace(/\s+/g,'').replace(/(?:per|\/)(?:effervescent)?(?:tablet|capsule|unit|dose)$/,'').replace(/,/g,'.');
export function formKey(v:unknown){
 const f=base(v).replace(/-/g,' ').replace(/\btablets\b/g,'tablet').replace(/\bcapsules\b/g,'capsule').replace(/\s+/g,' ');
 return /^(?:soluble|effervescent) tablet$/.test(f)?'effervescent/soluble tablet':f.replace(/[^\p{L}\p{N}/ ]/gu,'');
}
const list=(v:VariantLike):Ing[]=>(Array.isArray(v?.ingredients)?v.ingredients:Array.isArray(v?.apis)?v.apis:[])||[];

export const strengthSet=(v:VariantLike)=>list(v).map(i=>ingredientKey(i?.name)+'|'+strengthKey(i?.strength)).sort();

export function variantKey(v:VariantLike,opts:{brand?:boolean}={}):string{
 return [opts.brand?ingredientKey(v?.name??v?.product_name):'',strengthSet(v).join(';'),formKey(v?.form),base(v?.route)].join('#');
}

export const sameStrengths=(a:VariantLike,b:VariantLike)=>{
 const x=strengthSet(a),y=strengthSet(b);
 return x.length>0&&x.length===y.length&&x.every((k,i)=>k===y[i]);
};
export const routeCompatible=(a:VariantLike,b:VariantLike)=>{const x=base(a?.route),y=base(b?.route);return !x||!y||x===y;};
export const sameVariant=(a:VariantLike,b:VariantLike)=>sameStrengths(a,b)&&formKey(a?.form)===formKey(b?.form)&&routeCompatible(a,b);

// Keeps the first entry of each identity; the caller merges sources. Never drops a distinct identity.
export function dedupeVariants<T extends VariantLike>(items:T[],opts:{brand?:boolean;onDuplicate?:(kept:T,dropped:T)=>void}={}):T[]{
 const seen=new Map<string,T>();
 for(const it of items){const k=variantKey(it,opts),prior=seen.get(k);if(!prior)seen.set(k,it);else opts.onDuplicate?.(prior,it);}
 return [...seen.values()];
}
