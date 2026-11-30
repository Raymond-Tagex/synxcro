/** The editable fields of a stock item, shared by the add and edit forms. */
export function ItemFields({ item }: { item?: any }) {
  const v = (k: string) => (item?.[k] ?? "") as string | number;
  return (
    <>
      <div className="grid cols-2">
        <label className="field"><span>Name</span><input name="name" required defaultValue={v("name")} /></label>
        <label className="field"><span>Unit</span><input name="unit" defaultValue={v("unit")} placeholder="Each, Meter, Roll…" /></label>
        <label className="field"><span>Category</span><input name="category" defaultValue={v("category")} /></label>
        <label className="field"><span>Sub category</span><input name="sub_category" defaultValue={v("sub_category")} /></label>
        <label className="field"><span>Stock type</span><input name="stock_type" defaultValue={v("stock_type")} placeholder="Stock Item, Non-Stock…" /></label>
        <label className="field"><span>Status</span>
          <select name="status" defaultValue={(item?.status as string) ?? "Active"}>
            {["Active", "Under Review", "Discontinued", "Obsolete", "Not in source list"].map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="field"><span>On hand</span><input name="current_stock" inputMode="decimal" defaultValue={v("current_stock")} /></label>
        <label className="field"><span>Warehouse</span><input name="warehouse" defaultValue={v("warehouse")} /></label>
        <label className="field"><span>Storage location</span><input name="storage_location" defaultValue={v("storage_location")} /></label>
        <label className="field"><span>Bin</span><input name="bin_number" defaultValue={v("bin_number")} /></label>
        <label className="field"><span>Manufacturer</span><input name="manufacturer" defaultValue={v("manufacturer")} /></label>
        <label className="field"><span>Manufacturer part no.</span><input name="manufacturer_part" defaultValue={v("manufacturer_part")} /></label>
        <label className="field"><span>Unit cost (R)</span><input name="unit_cost" inputMode="decimal" defaultValue={v("unit_cost")} /></label>
        <label className="field"><span>Selling price (R)</span><input name="selling_price" inputMode="decimal" defaultValue={v("selling_price")} /></label>
        <label className="field"><span>Brand</span><input name="brand" defaultValue={v("brand")} /></label>
        <label className="field"><span>Legacy code</span><input name="legacy_code" defaultValue={v("legacy_code")} /></label>
        <label className="field"><span>Preferred supplier</span><input name="preferred_supplier" defaultValue={v("preferred_supplier")} /></label>
        <label className="field"><span>Minimum stock</span><input name="minimum_stock" inputMode="decimal" defaultValue={v("minimum_stock")} /></label>
        <label className="field"><span>Maximum stock</span><input name="maximum_stock" inputMode="decimal" defaultValue={v("maximum_stock")} /></label>
        <label className="field"><span>Re-order level</span><input name="reorder_level" inputMode="decimal" defaultValue={v("reorder_level")} /></label>
      </div>
      <label className="field"><span>Description</span><input name="description" defaultValue={v("description")} /></label>
    </>
  );
}
