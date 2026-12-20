<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
class Register extends Model {
    public $timestamps = false;
    protected $guarded = ['id'];
    public function branch(): BelongsTo { return $this->belongsTo(Branch::class); }
    public function sessions(): HasMany { return $this->hasMany(RegisterSession::class); }
}
