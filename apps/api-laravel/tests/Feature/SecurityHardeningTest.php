<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Item;
use App\Models\Raffle;
use App\Models\Store;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SecurityHardeningTest extends TestCase
{
    use RefreshDatabase;

    private Store $storeA;
    private Store $storeB;
    private User $adminA;
    private User $adminB;
    private User $superAdmin;
    private string $testPassword;

    protected function setUp(): void
    {
        parent::setUp();

        $this->testPassword = 'pw-' . Str::random(16);

        $this->storeA = Store::create([
            'id'        => Str::uuid()->toString(),
            'name'      => 'Tienda Alpha',
            'plan'      => 'PRO',
            'is_active' => true,
        ]);

        $this->storeB = Store::create([
            'id'        => Str::uuid()->toString(),
            'name'      => 'Tienda Beta',
            'plan'      => 'PRO',
            'is_active' => true,
        ]);

        $this->adminA = User::create([
            'id'         => Str::uuid()->toString(),
            'tenant_id'  => $this->storeA->id,
            'first_name' => 'Admin',
            'last_name'  => 'Alpha',
            'username'   => 'admin_alpha',
            'email'      => 'alpha@test.com',
            'password'   => Hash::make($this->testPassword),
            'role'       => 'ADMIN',
        ]);

        $this->adminB = User::create([
            'id'         => Str::uuid()->toString(),
            'tenant_id'  => $this->storeB->id,
            'first_name' => 'Admin',
            'last_name'  => 'Beta',
            'username'   => 'admin_beta',
            'email'      => 'beta@test.com',
            'password'   => Hash::make($this->testPassword),
            'role'       => 'ADMIN',
        ]);

        $this->superAdmin = User::create([
            'id'         => Str::uuid()->toString(),
            'tenant_id'  => $this->storeA->id,
            'first_name' => 'Super',
            'last_name'  => 'Admin',
            'username'   => 'superadmin',
            'email'      => 'super@test.com',
            'password'   => Hash::make($this->testPassword),
            'role'       => 'SUPER_ADMIN',
        ]);
    }

    public function test_migrate_debug_route_is_not_exposed(): void
    {
        $response = $this->getJson('/api/migrate-debug');
        $response->assertStatus(404);
    }

    public function test_saas_store_management_endpoints_require_super_admin(): void
    {
        Sanctum::actingAs($this->adminA);

        $this->getJson('/api/saas/stores')->assertStatus(403);
        $this->postJson('/api/saas/stores', [
            'name'       => 'Tienda Intrusa',
            'ownerEmail' => 'intrusa@test.com',
        ])->assertStatus(403);
        $this->putJson("/api/saas/stores/{$this->storeB->id}", [
            'name'       => 'Hackeada',
            'ownerEmail' => 'hack@test.com',
        ])->assertStatus(403);
        $this->patchJson("/api/saas/stores/{$this->storeB->id}/status", [
            'isActive' => false,
        ])->assertStatus(403);
        $this->deleteJson("/api/saas/stores/{$this->storeB->id}")->assertStatus(403);
        $this->getJson('/api/saas/metrics')->assertStatus(403);

        // El SUPER_ADMIN sí puede consultar las tiendas globales
        Sanctum::actingAs($this->superAdmin);
        $this->getJson('/api/saas/stores')->assertStatus(200);
        $this->getJson('/api/saas/metrics')->assertStatus(200);
    }

    public function test_suspended_store_blocks_login_and_authenticated_requests(): void
    {
        $this->storeA->update(['is_active' => false]);

        $loginResponse = $this->postJson('/api/login', [
            'username' => 'admin_alpha',
            'password' => $this->testPassword,
        ]);
        $loginResponse->assertStatus(403)
            ->assertJsonPath('code', 'STORE_SUSPENDED');

        Sanctum::actingAs($this->adminA);
        $apiResponse = $this->getJson('/api/items');
        $apiResponse->assertStatus(403)
            ->assertJsonPath('error', 'STORE_SUSPENDED');
    }

    public function test_same_device_fingerprint_does_not_revoke_other_tenant_token(): void
    {
        $headers = [
            'User-Agent' => 'MerxPOS-Browser-Test/1.0',
            'REMOTE_ADDR' => '203.0.113.10',
        ];

        $resA = $this->withHeaders($headers)->postJson('/api/login', [
            'username' => 'admin_alpha',
            'password' => $this->testPassword,
        ]);
        $resA->assertStatus(200);
        $tokenA = $resA->json('token');

        $resB = $this->withHeaders($headers)->postJson('/api/login', [
            'username' => 'admin_beta',
            'password' => $this->testPassword,
        ]);
        $resB->assertStatus(200);

        // Ambos tokens deben seguir activos en base de datos
        $this->assertSame(2, PersonalAccessToken::count());

        $this->withToken($tokenA)->getJson('/api/user')
            ->assertStatus(200)
            ->assertJsonPath('tenant_id', $this->storeA->id);
    }

    public function test_tenant_isolation_prevents_cross_tenant_read_and_delete(): void
    {
        $categoryB = Category::withoutGlobalScopes()->create([
            'id'         => Str::uuid()->toString(),
            'tenant_id'  => $this->storeB->id,
            'name'       => 'Categoría Privada Beta',
            'sort_order' => 1,
        ]);

        $itemB = Item::withoutGlobalScopes()->create([
            'id'          => Str::uuid()->toString(),
            'tenant_id'   => $this->storeB->id,
            'name'        => 'Producto Privado Beta',
            'category_id' => $categoryB->id,
            'cost_price'  => 2.0,
            'unit_price'  => 5.0,
            'stock'       => 10,
        ]);

        $raffleB = Raffle::withoutGlobalScopes()->create([
            'id'        => Str::uuid()->toString(),
            'tenant_id' => $this->storeB->id,
            'name'      => 'Sorteo Privado Beta',
            'status'    => 'draft',
        ]);

        Sanctum::actingAs($this->adminA);

        // No debe listar productos ni categorías de Tienda B
        $itemsRes = $this->getJson('/api/items')->assertStatus(200);
        $this->assertEmpty($itemsRes->json('data'));

        $catsRes = $this->getJson('/api/categories')->assertStatus(200);
        $this->assertEmpty($catsRes->json());

        // Intentar ver/borrar recursos de Tienda B debe responder 404 y no eliminar nada
        $this->deleteJson("/api/categories/{$categoryB->id}")->assertStatus(404);
        $this->getJson("/api/raffles/{$raffleB->id}")->assertStatus(404);

        $this->assertDatabaseHas('categories', ['id' => $categoryB->id]);
        $this->assertDatabaseHas('items', ['id' => $itemB->id]);
        $this->assertDatabaseHas('raffles', ['id' => $raffleB->id]);
    }

    public function test_validation_errors_return_422_without_stack_trace(): void
    {
        config(['app.debug' => false]);

        $response = $this->postJson('/api/login', []);
        $response->assertStatus(422)
            ->assertJsonValidationErrors(['username', 'password']);

        $this->assertArrayNotHasKey('trace', $response->json());
    }
}
