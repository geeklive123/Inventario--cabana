<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
class RegisterSession extends Model {
    public $timestamps = false;
    protected $guarded = ['id'];
    public function register(): BelongsTo { return $this->belongsTo(Register::class); }
    public function cashier(): BelongsTo { return $this->belongsTo(User::class,'user_id'); }
    public function qrAttempts(): HasMany { return $this->hasMany(QrPaymentAttempt::class); }
}
