import type { Metadata } from '../types';
export function MetadataFields({ value, onChange, disabled = false }: { value: Metadata; onChange: (value: Metadata) => void; disabled?: boolean }) {
  const set = (patch: Partial<Metadata>) => onChange({ ...value, ...patch });
  return <fieldset disabled={disabled} className="metadata-fields">
    <label>Title<input required maxLength={200} value={value.title} onChange={e => set({ title: e.target.value })} placeholder="Give this moment a name"/></label>
    <div className="field-row"><label>Category<input required maxLength={100} value={value.category} onChange={e => set({ category: e.target.value })} placeholder="e.g. Street photography"/></label><label>Date taken<input type="date" required value={value.date} onChange={e => set({ date: e.target.value })}/></label></div>
    <label>Description<textarea maxLength={5000} rows={2} value={value.description} onChange={e => set({ description: e.target.value })} placeholder="A little context behind the frame (optional)"/></label>
    <label>External link <span className="muted">(optional)</span><input type="url" pattern="https://.*" maxLength={2048} value={value.linkUrl || ''} onChange={e => set({ linkUrl: e.target.value || null })} placeholder="https://"/></label>
    <label className="checkbox-label"><input type="checkbox" checked={value.featured} onChange={e => set({ featured: e.target.checked })}/>Feature this photograph</label>
  </fieldset>;
}
