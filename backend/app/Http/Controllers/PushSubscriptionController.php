<?php
namespace App\Http\Controllers;

use App\Services\PushAlerts;
use App\Services\PushGateway;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Avisos en el equipo de cada administrador: activar, elegir cuáles, probar y quitar. */
class PushSubscriptionController extends Controller {
    private const MAX_DEVICES=10;

    public function show(Request $request, PushAlerts $alerts) {
        return response()->json(['public_key'=>PushGateway::configured() ? (string)config('services.webpush.public_key') : null,'topics'=>$alerts->topicsFor($request->user())]);
    }

    public function store(Request $request, PushAlerts $alerts) {
        abort_unless(PushGateway::configured(),409,'Los avisos todavía no están configurados en el servidor.');
        $key=fn(int $bytes)=>fn($attribute,$value,$fail)=>is_string($value) && preg_match('/\A[A-Za-z0-9_-]+\z/',$value) && strlen((string)base64_decode(strtr($value,'-_','+/'))) === $bytes
            ? null : $fail('La clave del navegador no es válida.');
        $data=$request->validate(['endpoint'=>['required','string','max:1000',fn($attribute,$value,$fail)=>is_string($value) && PushGateway::acceptsEndpoint($value) ? null : $fail('Este navegador usa un servicio de avisos que no se admite.')],
            'keys'=>'required|array','keys.p256dh'=>['required',$key(65)],'keys.auth'=>['required',$key(16)],
            // Sin elección (al volver a abrir la app) se respeta la que ya tenía ese equipo.
            'topics'=>'sometimes|array:'.implode(',',array_keys(PushAlerts::TOPICS)),'topics.*'=>'required|boolean']);
        $user=(int)$request->user()->id;
        $hash=hash('sha256',$data['endpoint']);
        $row=DB::transaction(function () use ($user,$hash,$data) {
            $current=DB::table('push_subscriptions')->where('endpoint_hash',$hash)->lockForUpdate()->first();
            // Si otra persona entra en el mismo equipo, el equipo pasa a ser suyo, sin las preferencias anteriores.
            $mine=$current && (int)$current->user_id === $user;
            $topics=[];
            foreach (array_keys(PushAlerts::TOPICS) as $topic) $topics[$topic]=(bool)($data['topics'][$topic] ?? ($mine ? $current->$topic : true));
            DB::table('push_subscriptions')->updateOrInsert(['endpoint_hash'=>$hash],
                ['user_id'=>$user,'endpoint'=>$data['endpoint'],'public_key'=>$data['keys']['p256dh'],'auth_token'=>$data['keys']['auth'],
                    'updated_at'=>now(),'created_at'=>$current->created_at ?? now()]+$topics);
            $keep=DB::table('push_subscriptions')->where('user_id',$user)->orderByDesc('updated_at')->orderByDesc('id')->limit(self::MAX_DEVICES)->pluck('id');
            DB::table('push_subscriptions')->where('user_id',$user)->whereNotIn('id',$keep)->delete();
            return $topics;
        });
        return response()->json(['topics'=>array_intersect_key($row,array_flip($alerts->topicsFor($request->user())))]);
    }

    public function destroy(Request $request) {
        $data=$request->validate(['endpoint'=>'required|string|max:1000']);
        DB::table('push_subscriptions')->where('user_id',$request->user()->id)->where('endpoint_hash',hash('sha256',$data['endpoint']))->delete();
        return response()->noContent();
    }

    public function test(Request $request, PushAlerts $alerts) {
        $data=$request->validate(['endpoint'=>'required|string|max:1000']);
        abort_unless(PushGateway::configured(),409,'Los avisos todavía no están configurados en el servidor.');
        $row=DB::table('push_subscriptions')->where('user_id',$request->user()->id)->where('endpoint_hash',hash('sha256',$data['endpoint']))->first();
        abort_unless($row,404,'Este equipo no tiene los avisos activados.');
        abort_unless($alerts->deliver($row,['title'=>'Avisos activados','body'=>'Así te llegarán los avisos de Importadora Cabana.','path'=>'','branch'=>null,'tag'=>'prueba']),
            502,'No se pudo entregar el aviso. Apágalos y vuelve a activarlos en este equipo.');
        return response()->noContent();
    }
}
