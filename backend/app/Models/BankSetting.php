<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;
class BankSetting extends Model {
    protected $guarded=['id']; protected $hidden=['credentials'];
    public $incrementing=false;
    protected function casts(): array { return ['credentials'=>'encrypted:array','enabled'=>'boolean','validated_at'=>'datetime']; }
}