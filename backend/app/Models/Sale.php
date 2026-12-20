<?php
namespace App\Models;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
class Sale extends Model {
    protected $guarded = ['id'];
    public function qrAttempt(): BelongsTo { return $this->belongsTo(QrPaymentAttempt::class,'qr_payment_attempt_id'); }
    public function registerSession(): BelongsTo { return $this->belongsTo(RegisterSession::class); }
}
