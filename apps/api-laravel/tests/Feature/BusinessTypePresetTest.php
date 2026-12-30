<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Store;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BusinessTypePresetTest extends TestCase
{
    use RefreshDatabase;

    public function test_switching_store_to_mascotas_replaces_empty_bodega_categories(): void
    {
        $store = Store::create([
            'id'            => Str::uuid()->toString(),
            'name'          => 'Pet Shop Demo',
            'business_type' => 'MINIMARKET',
            'is_active'     => true,
        ]);

        foreach (Store::defaultCategoriesFor('MINIMARKET') as $cat) {
            Category::withoutGlobalScopes()->create([
                'id'         => Str::uuid()->toString(),
                'tenant_id'  => $store->id,
                'name'       => $cat['name'],
                'sort_order' => $cat['sort_order'],
            ]);
        }

        $admin = User::create([
            'id'         => Str::uuid()->toString(),
            'tenant_id'  => $store->id,
            'first_name' => 'Ana',
            'last_name'  => 'Perez',
            'username'   => 'pet_admin',
            'email'      => 'petshop@test.com',
            'password'   => Hash::make(Str::random(16)),
            'role'       => 'ADMIN',
        ]);

        Sanctum::actingAs($admin);

        $this->patchJson('/api/settings', [
            'business_type' => 'MASCOTAS',
        ])->assertStatus(200);

        $this->assertDatabaseHas('stores', [
            'id'            => $store->id,
            'business_type' => 'MASCOTAS',
        ]);

        $categoriesRes = $this->getJson('/api/categories')->assertStatus(200);
        $names = collect($categoriesRes->json())->pluck('name')->all();

        $this->assertContains('Alimentos y Perrarina', $names);
        $this->assertContains('Higiene y Peluquería', $names);
        $this->assertNotContains('Víveres y Despensa', $names);
    }
}
