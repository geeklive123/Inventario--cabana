<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class QrAttemptEvent extends Model {
    public $timestamps = false;
    protected $guarded = ['id'];
    protected static function booted(): void {
        static::updating(fn () => throw new \LogicException('Los eventos QR no se modifican.'));
        static::deleting(fn () => throw new \LogicException('Los eventos QR no se eliminan.'));
    }
    public function attempt(): BelongsTo { return $this->belongsTo(QrPaymentAttempt::class,'qr_payment_attempt_id'); }
    public function actor(): BelongsTo { return $this->belongsTo(User::class,'user_id'); }
}
