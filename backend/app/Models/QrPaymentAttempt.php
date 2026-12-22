<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class QrPaymentAttempt extends Model {
    protected $guarded = ['id'];
    protected static function booted(): void {
        static::saved(function (self $attempt) {
            if ($attempt->status === 'review' && ($attempt->wasRecentlyCreated || $attempt->wasChanged('status'))) \App\Services\PushAlerts::qrReview((int)$attempt->id);
        });
    }
    protected $hidden = ['request_key','payload_hash','bank_evidence','qr_image','bank_payment_scope','bank_payment_id'];
    protected function casts(): array { return ['cart_snapshot'=>'array','bank_evidence'=>'array','expires_at'=>'datetime','last_checked_at'=>'datetime','total_cents'=>'integer','sale_total_cents'=>'integer','cash_amount_cents'=>'integer']; }
    public function cashier(): BelongsTo { return $this->belongsTo(User::class,'user_id'); }
    public function registerSession(): BelongsTo { return $this->belongsTo(RegisterSession::class,'register_session_id'); }
    public function register(): BelongsTo { return $this->belongsTo(Register::class,'register_id'); }
    public function branch(): BelongsTo { return $this->belongsTo(Branch::class,'branch_id'); }
    public function events(): HasMany { return $this->hasMany(QrAttemptEvent::class); }
    public function sale(): HasOne { return $this->hasOne(Sale::class); }
}
