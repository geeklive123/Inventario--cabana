<?php

namespace Tests\Feature;

// use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExampleTest extends TestCase
{
    /**
     * A basic test example.
     */
    public function test_the_application_returns_a_successful_response(): void
    {
        $this->withoutVite();
        $response = $this->get('/');

        $response->assertStatus(200)->assertSee('<div id="root"></div>', false);
        $this->getJson('/api/me')->assertUnauthorized();
        $this->getJson('/api/ruta-inexistente')->assertNotFound();
    }
}
