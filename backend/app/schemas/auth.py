"""Authentication request and response schemas."""

import re

from pydantic import BaseModel, EmailStr, Field, field_validator


_COMMON_WEAK_PASSWORDS = frozenset(
    {
        "password1",
        "password12",
        "password123",
        "12345678",
        "123456789",
        "1234567890",
        "qwerty123",
        "abc12345",
        "welcome1",
        "pass1234",
        "admin123",
        "letmein1",
    }
)


def _validate_password_strength(value: str) -> str:
    if len(value) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if value.strip().lower() in _COMMON_WEAK_PASSWORDS:
        raise ValueError("Password is too common. Please choose a stronger, unique password.")
    if not re.search(r"[A-Za-z]", value) or not re.search(r"\d", value):
        raise ValueError("Password must include at least one letter and one number.")
    return value


class UserRegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=100)
    phone: str | None = Field(default=None, max_length=24)
    accepted_terms: bool = True

    @field_validator("full_name")
    @classmethod
    def check_full_name(cls, v: str) -> str:
        clean = v.strip()
        if len(clean) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return clean

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, v: str) -> str:
        return _validate_password_strength(v)

    @field_validator("phone")
    @classmethod
    def check_phone(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        cleaned = re.sub(r"[\s()-]", "", v.strip())
        if not re.match(r"^\+?\d{7,15}$", cleaned):
            raise ValueError("Enter a valid phone number (7–15 digits).")
        return cleaned

    @field_validator("accepted_terms")
    @classmethod
    def check_accepted_terms(cls, v: bool) -> bool:
        if not v:
            raise ValueError("You must accept the Terms of Service and Privacy Policy to register.")
        return v


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class UserSummaryResponse(BaseModel):
    id: str
    email: EmailStr
    full_name: str
    role: str
    status: str
    account_status: str = "active"
    is_verified: bool = False
    email_verified: bool = False
    phone: str | None = None
    onboarding_completed: bool


class AuthSessionResponse(BaseModel):
    user: UserSummaryResponse
    csrf_token: str
    message: str
    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str | None = None


class RefreshTokenRequest(BaseModel):
    refresh_token: str | None = None


class LogoutRequest(BaseModel):
    refresh_token: str | None = None
    all_devices: bool = False


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ForgotPasswordResponse(BaseModel):
    message: str
    expires_in_minutes: int
    email_delivery_configured: bool = False
    dev_reset_code: str | None = None


class EmailVerificationSendResponse(BaseModel):
    message: str
    expires_in_minutes: int
    email_delivery_configured: bool = False
    dev_verification_code: str | None = None


class VerifyEmailRequest(BaseModel):
    code: str = Field(min_length=6, max_length=32)


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=6, max_length=32)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_new_password(cls, v: str) -> str:
        return _validate_password_strength(v)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_change_password(cls, v: str) -> str:
        return _validate_password_strength(v)
