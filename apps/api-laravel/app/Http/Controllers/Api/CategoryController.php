<?php

declare(strict_types=1);

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Category;
use App\Models\Item;
use App\Models\Store;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class CategoryController extends Controller
{
    /**
     * POST /api/categories
     * Crea una nueva categoría personalizada para la tienda actual (o devuelve si ya existe con ese nombre).
     */
    public function store(Request $request): JsonResponse
    {
        $request->validate([
            'name' => 'required|string|max:100',
        ]);

        $name = trim((string) $request->input('name'));
        if ($name === '') {
            return response()->json(['message' => 'El nombre de la categoría no puede estar vacío.'], 422);
        }

        $tenantId = Auth::user()->tenant_id;

        // Evitar duplicados (case-insensitive) en la misma tienda
        $existing = Category::whereRaw('LOWER(name) = ?', [mb_strtolower($name)])->first();
        if ($existing) {
            return response()->json($existing, 200);
        }

        $maxOrder = (int) (Category::max('sort_order') ?? 0);

        $category = Category::create([
            'id'         => Str::uuid()->toString(),
            'tenant_id'  => $tenantId,
            'name'       => $name,
            'sort_order' => $maxOrder + 1,
        ]);

        return response()->json($category, 201);
    }

    /**
     * DELETE /api/categories/{id}
     * Elimina una categoría del tenant actual (desasocia productos sin borrarlos).
     */
    public function destroy(string $id): JsonResponse
    {
        $category = Category::findOrFail($id);

        DB::transaction(function () use ($category) {
            Item::where('category_id', $category->id)->update(['category_id' => null]);
            $category->delete();
        });

        return response()->json(['status' => 'ok', 'message' => 'Categoría eliminada.']);
    }

    /**
     * POST /api/categories/preset
     * Reemplaza categorías vacías (sin productos) por las del rubro indicado,
     * o agrega las que falten sin tocar las categorías que ya tienen productos.
     */
    public function applyPreset(Request $request): JsonResponse
    {
        $request->validate([
            'business_type' => ['required', 'string', Rule::in(Store::BUSINESS_TYPES)],
            'replace_empty' => 'sometimes|boolean',
        ]);

        $tenantId = Auth::user()->tenant_id;
        $businessType = strtoupper((string) $request->input('business_type'));
        $replaceEmpty = $request->boolean('replace_empty', true);

        $categories = self::syncCategoriesForBusinessType($tenantId, $businessType, $replaceEmpty);

        return response()->json([
            'status'     => 'ok',
            'categories' => $categories,
        ]);
    }

    /**
     * Sincroniza categorías cuando cambia el rubro de la tienda:
     * solo elimina categorías que NO tienen productos asignados, y crea las del nuevo rubro.
     */
    public static function syncCategoriesForBusinessType(string $tenantId, string $businessType, bool $replaceEmpty = true): array
    {
        return DB::transaction(function () use ($tenantId, $businessType, $replaceEmpty) {
            if ($replaceEmpty) {
                $usedCategoryIds = Item::withoutGlobalScopes()
                    ->where('tenant_id', $tenantId)
                    ->whereNotNull('category_id')
                    ->pluck('category_id')
                    ->unique()
                    ->all();

                Category::withoutGlobalScopes()
                    ->where('tenant_id', $tenantId)
                    ->when(!empty($usedCategoryIds), fn ($q) => $q->whereNotIn('id', $usedCategoryIds))
                    ->delete();
            }

            $existingNames = Category::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->pluck('name')
                ->map(fn ($n) => mb_strtolower((string) $n))
                ->all();

            foreach (Store::defaultCategoriesFor($businessType) as $cat) {
                if (!in_array(mb_strtolower($cat['name']), $existingNames, true)) {
                    Category::withoutGlobalScopes()->create([
                        'id'         => Str::uuid()->toString(),
                        'tenant_id'  => $tenantId,
                        'name'       => $cat['name'],
                        'sort_order' => $cat['sort_order'],
                    ]);
                }
            }

            return Category::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->select(['id', 'name', 'sort_order'])
                ->orderBy('sort_order')
                ->get()
                ->toArray();
        });
    }
}
