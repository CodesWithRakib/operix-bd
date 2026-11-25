'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  formatBdtMinor,
  parseBdtStringToMinor,
  type CategoryDto,
  type ProductListDto,
} from '@operix/contracts';
import {
  Button,
  FormField,
  Input,
  NativeSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import {
  useCreateCategoryMutation,
  useCreateProductMutation,
  useUpdateProductMutation,
} from '../api/catalog.api';

interface VariantFormRow {
  id?: string;
  sku: string;
  variantName: string;
  sellingBdt: string;
  costBdt: string;
  stockQuantity: string;
  lowStockThreshold: string;
}

interface ProductFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  categories: readonly CategoryDto[];
  canReadCost: boolean;
  editingProduct?: ProductListDto | null;
}

function emptyVariant(): VariantFormRow {
  return {
    sku: '',
    variantName: '',
    sellingBdt: '0',
    costBdt: '',
    stockQuantity: '0',
    lowStockThreshold: '5',
  };
}

export function ProductFormDrawer({
  open,
  onOpenChange,
  tenantId,
  categories,
  canReadCost,
  editingProduct,
}: ProductFormDrawerProps) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [variants, setVariants] = useState<VariantFormRow[]>([emptyVariant()]);
  const [formError, setFormError] = useState<string | null>(null);

  const [createCategory, createCategoryState] = useCreateCategoryMutation();
  const [createProduct, createState] = useCreateProductMutation();
  const [updateProduct, updateState] = useUpdateProductMutation();

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (editingProduct) {
      setName(editingProduct.name);
      setCategoryId(editingProduct.categoryId ?? '');
      setDescription(editingProduct.description ?? '');
      setIsActive(editingProduct.isActive);
      setVariants(
        editingProduct.variants.length > 0
          ? editingProduct.variants.map((v) => ({
              id: v.id,
              sku: v.sku,
              variantName: v.variantName,
              sellingBdt: formatBdtMinor(v.sellingPriceMinor, 'en')
                .replace(/^৳\s*/, '')
                .replace(/,/g, ''),
              costBdt:
                v.costPriceMinor !== null && v.costPriceMinor !== undefined
                  ? formatBdtMinor(v.costPriceMinor, 'en')
                      .replace(/^৳\s*/, '')
                      .replace(/,/g, '')
                  : '',
              stockQuantity: String(v.stockQuantity),
              lowStockThreshold: String(v.lowStockThreshold),
            }))
          : [emptyVariant()],
      );
    } else {
      setName('');
      setCategoryId('');
      setDescription('');
      setIsActive(true);
      setVariants([emptyVariant()]);
    }
  }, [open, editingProduct]);

  async function handleQuickCategory() {
    if (!newCategoryName.trim()) return;
    setFormError(null);
    try {
      const res = await createCategory({
        tenantId,
        body: { name: newCategoryName.trim() },
      }).unwrap();
      setCategoryId(res.data.id);
      setNewCategoryName('');
    } catch (err) {
      setFormError(parseRtkError(err)?.message ?? 'Unable to add category.');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    try {
      const parsedVariants = variants.map((v) => {
        const sellingPriceMinor = parseBdtStringToMinor(v.sellingBdt);
        const costPriceMinor =
          canReadCost && v.costBdt.trim() ? parseBdtStringToMinor(v.costBdt) : undefined;
        const lowStockThreshold = Math.max(0, Number.parseInt(v.lowStockThreshold || '5', 10));
        const stockQuantity = Math.max(0, Number.parseInt(v.stockQuantity || '0', 10));
        return {
          ...(v.id ? { id: v.id } : {}),
          sku: v.sku.trim(),
          variantName: v.variantName.trim(),
          sellingPriceMinor,
          ...(costPriceMinor !== undefined ? { costPriceMinor } : {}),
          stockQuantity,
          lowStockThreshold,
          isActive: true,
        };
      });

      if (editingProduct) {
        await updateProduct({
          tenantId,
          productId: editingProduct.id,
          body: {
            name: name.trim(),
            categoryId: categoryId || null,
            description: description.trim() || null,
            isActive,
            variants: parsedVariants.map((pv) => ({
              ...(pv.id ? { id: pv.id } : {}),
              sku: pv.sku,
              variantName: pv.variantName,
              sellingPriceMinor: pv.sellingPriceMinor,
              ...(pv.costPriceMinor !== undefined ? { costPriceMinor: pv.costPriceMinor } : {}),
              lowStockThreshold: pv.lowStockThreshold,
              isActive: pv.isActive,
            })),
          },
        }).unwrap();
      } else {
        await createProduct({
          tenantId,
          body: {
            name: name.trim(),
            categoryId: categoryId || null,
            description: description.trim() || null,
            isActive,
            variants: parsedVariants,
          },
        }).unwrap();
      }

      onOpenChange(false);
    } catch (err) {
      setFormError(
        parseRtkError(err)?.message ??
          (err instanceof Error ? err.message : 'Unable to save product.'),
      );
    }
  }

  const submitting = createState.isLoading || updateState.isLoading;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="max-w-xl overflow-y-auto p-0">
        <SheetHeader>
          <SheetTitle>{editingProduct ? 'Edit Product & SKUs' : 'New Product & SKUs'}</SheetTitle>
          <SheetDescription>
            Prices are converted cleanly into integer BDT poysha; existing order snapshots are never altered.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          {formError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {formError}
            </div>
          ) : null}

          <FormField label="Product Name" htmlFor="prod-name">
            <Input
              id="prod-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Dhakai Jamdani Saree"
            />
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Category" htmlFor="prod-cat">
              <NativeSelect
                id="prod-cat"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>

            <FormField label="Quick Add Category" htmlFor="quick-cat">
              <div className="flex gap-1.5">
                <Input
                  id="quick-cat"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="New category"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={createCategoryState.isLoading || !newCategoryName.trim()}
                  onClick={() => void handleQuickCategory()}
                >
                  Add
                </Button>
              </div>
            </FormField>
          </div>

          <FormField label="Description" htmlFor="prod-desc">
            <Textarea
              id="prod-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Fabric, dimensions, or delivery guidance"
            />
          </FormField>

          <div className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2">
            <span className="text-xs font-medium text-foreground">Product active for orders</span>
            <input
              type="checkbox"
              aria-label="Product active"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 cursor-pointer accent-primary"
            />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-foreground">SKU Variants ({variants.length})</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setVariants((prev) => [...prev, emptyVariant()])}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Variant</span>
              </Button>
            </div>

            {variants.map((v, idx) => (
              <div
                key={v.id ?? `new-${idx}`}
                className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Variant #{idx + 1}
                  </span>
                  {!v.id && variants.length > 1 ? (
                    <button
                      type="button"
                      aria-label={`Remove variant ${idx + 1}`}
                      onClick={() =>
                        setVariants((prev) => prev.filter((_, rowIdx) => rowIdx !== idx))
                      }
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <FormField label="SKU" htmlFor={`sku-${idx}`}>
                    <Input
                      id={`sku-${idx}`}
                      required
                      value={v.sku}
                      onChange={(e) =>
                        setVariants((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, sku: e.target.value } : row)),
                        )
                      }
                      placeholder="JMD-MRN-01"
                    />
                  </FormField>
                  <FormField label="Variant Label" htmlFor={`vname-${idx}`}>
                    <Input
                      id={`vname-${idx}`}
                      required
                      value={v.variantName}
                      onChange={(e) =>
                        setVariants((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, variantName: e.target.value } : row,
                          ),
                        )
                      }
                      placeholder="Maroon / L"
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <FormField label="Price (BDT)" htmlFor={`sell-${idx}`}>
                    <Input
                      id={`sell-${idx}`}
                      required
                      value={v.sellingBdt}
                      onChange={(e) =>
                        setVariants((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, sellingBdt: e.target.value } : row,
                          ),
                        )
                      }
                      placeholder="1450.00"
                    />
                  </FormField>

                  {canReadCost ? (
                    <FormField label="Cost (BDT)" htmlFor={`cost-${idx}`}>
                      <Input
                        id={`cost-${idx}`}
                        value={v.costBdt}
                        onChange={(e) =>
                          setVariants((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, costBdt: e.target.value } : row,
                            ),
                          )
                        }
                        placeholder="900.00"
                      />
                    </FormField>
                  ) : null}

                  {!editingProduct || !v.id ? (
                    <FormField label="Opening Stock" htmlFor={`stk-${idx}`}>
                      <Input
                        id={`stk-${idx}`}
                        type="number"
                        min={0}
                        value={v.stockQuantity}
                        onChange={(e) =>
                          setVariants((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, stockQuantity: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    </FormField>
                  ) : null}

                  <FormField label="Low Threshold" htmlFor={`thr-${idx}`}>
                    <Input
                      id={`thr-${idx}`}
                      type="number"
                      min={0}
                      value={v.lowStockThreshold}
                      onChange={(e) =>
                        setVariants((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, lowStockThreshold: e.target.value } : row,
                          ),
                        )
                      }
                    />
                  </FormField>
                </div>
              </div>
            ))}
          </div>

          <SheetFooter className="px-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingProduct ? 'Update Product' : 'Create Product'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
