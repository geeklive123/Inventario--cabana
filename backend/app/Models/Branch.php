<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
class Branch extends Model {
    protected $guarded = ['id'];
    public function registers(): HasMany { return $this->hasMany(Register::class); }
    public function qrAttempts(): HasMany { return $this->hasMany(QrPaymentAttempt::class); }
}
