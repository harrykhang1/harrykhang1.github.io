# Đồng bộ giữa các máy (tùy chọn)

Trang thẻ ghi nhớ chạy bình thường khi chưa có `sync-config.js`. Khi có file đó, Harry mở
`/flashcards/?dongbo` một lần trên mỗi máy để hiện nút đăng nhập; khách xem trang không thấy nút này.

Cần: một dự án Firebase (gói miễn phí Spark), bật đăng nhập Google, thêm `harrykhang1.github.io`
vào Authorized domains, tạo Firestore và dán luật bên dưới (thay EMAIL bằng email Google của bạn,
chỉ trong Firebase console, không đưa vào repo).

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid
        && request.auth.token.email == "EMAIL" && request.auth.token.email_verified == true;
    }
  }
}
```

`sync-config.js` (cấu hình web của Firebase không phải mật khẩu; quyền nằm ở luật trên):

```js
export default { firebase: { apiKey: '...', authDomain: '...', projectId: '...', appId: '...' } };
```
