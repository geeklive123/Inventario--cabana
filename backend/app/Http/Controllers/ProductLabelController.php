<?php
namespace App\Http\Controllers;

use App\Services\ProductLabels;
use App\Support\TextInput;
use Illuminate\Http\Request;

/** Administración de categorías y marcas de productos. */
class ProductLabelController extends Controller {
    public function __construct(private readonly ProductLabels $labels) {}

    public function index(string $type) {
        return response()->json($this->rows($type));
    }

    public function store(Request $request, string $type) {
        $data=$this->input($request,['name'=>$this->nameRules()]);
        $this->labels->create($type,$data['name']);
        return response()->json($this->rows($type),201);
    }

    public function rename(Request $request, string $type) {
        $data=$this->input($request,['name'=>'required|string|max:255','new_name'=>$this->nameRules(),'merge'=>'sometimes|boolean']);
        $moved=$this->labels->rename($type,$data['name'],$data['new_name'],(bool)($data['merge'] ?? false));
        return response()->json(['moved'=>$moved,'labels'=>$this->rows($type)]);
    }

    public function remove(Request $request, string $type) {
        $data=$this->input($request,['name'=>'required|string|max:255','move_to'=>'sometimes|nullable|string|max:255']);
        $moved=$this->labels->remove($type,$data['name'],array_key_exists('move_to',$data),$data['move_to'] ?? null);
        return response()->json(['moved'=>$moved,'labels'=>$this->rows($type)]);
    }

    private function rows(string $type): array {
        return array_map(fn($r)=>$r+['is_default'=>ProductLabels::isDefault($type,$r['name'])],$this->labels->list($type));
    }

    private function nameRules(): array {
        return ['required','string','max:255',TextInput::plain(),TextInput::meaningful(2)];
    }

    private function input(Request $request, array $rules): array {
        if (is_string($request->input('new_name'))) $request->merge(['new_name'=>TextInput::trim($request->input('new_name'))]);
        return $request->validate($rules,[],['name'=>'nombre','new_name'=>'nombre','move_to'=>'destino']);
    }
}
