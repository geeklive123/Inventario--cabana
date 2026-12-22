<?php
namespace App\Http\Controllers;

use App\Services\RoleSections;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** Tabla de «Usuarios y roles»: qué vistas tiene cada rol y los roles propios. Solo el rol Administrador. */
class RoleSectionController extends Controller {
    public function __construct(private readonly RoleSections $sections) {}

    public function index() {
        return response()->json($this->sections->matrix());
    }

    public function update(Request $request) {
        $data=$request->validate(['role'=>'required|string|max:32','section'=>'required|string|max:64','enabled'=>'required|boolean:strict']);
        $this->sections->set($data['role'],$data['section'],$data['enabled']);
        return $this->index();
    }

    public function reset() {
        $this->sections->resetBase();
        return $this->index();
    }

    private function nameRules(?int $ignore=null): array {
        return ['required','string','max:40',TextInput::plain(),TextInput::meaningful(2),
            TextInput::uniqueCi('custom_roles','name',$ignore,[],null,'Ya existe un rol con ese nombre.'),
            function ($attribute,$value,$fail) {
                if (is_string($value) && in_array(TextInput::key($value),array_map(TextInput::key(...),RoleSections::BASE),true)) $fail('Ese nombre ya es de un rol base.');
            }];
    }

    public function store(Request $request) {
        $data=$request->validate(['name'=>$this->nameRules(),'base'=>['required','string',Rule::in(array_keys(RoleSections::BASE))]]);
        $this->sections->create(TextInput::trim($data['name']),$data['base']);
        return $this->index()->setStatusCode(201);
    }

    public function rename(Request $request, int $role) {
        $this->sections->rename($role,TextInput::trim($request->validate(['name'=>$this->nameRules($role)])['name']));
        return $this->index();
    }

    public function destroy(int $role) {
        $this->sections->delete($role);
        return $this->index();
    }
}
