<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" width="280" alt="Hwee">
  </picture>
</h1>

Tất cả phiên Claude Code của bạn trên một trang web.<br>Dùng trên máy tính và trên điện thoại.

[English](README.md) · Tiếng Việt

[Cài đặt](#1-cài-đặt) · [Phiên đầu tiên](#2-mở-phiên-đầu-tiên) · [Trả lời Claude](#3-trả-lời-claude) · [Điện thoại](#4-dùng-trên-điện-thoại) · [Chrome của bạn](#5-cho-claude-dùng-chrome-của-bạn) · [Khi gặp lỗi](#6-khi-gặp-lỗi)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/home-dark.png">
  <img src="docs/home-light.png" alt="Bên trái là danh sách phiên: hai phiên đang chờ bạn, hai phiên đang chạy. Bên phải là cuộc trò chuyện của một phiên.">
</picture>

</div>

Hwee chạy ngay trên máy của bạn và dùng tài khoản Claude bạn đang có. Bạn không cần API key và không cần tạo tài khoản Hwee.

Đây là bản hướng dẫn ngắn cho những việc thường làm nhất. [Bản tiếng Anh](README.md) có đầy đủ mọi tính năng. Bạn cũng đọc được hướng dẫn này ngay trong Hwee: mở **Settings**, mục **Help**.

> [!NOTE]
> Các nút trong Hwee dùng tiếng Anh. Trong hướng dẫn này, chữ **in đậm** luôn là chữ bạn thấy trên màn hình.

## 1. Cài đặt

Bạn cần máy Mac, Linux hoặc Windows, và hai thứ sau:

- [Node.js](https://nodejs.org) phiên bản 24 trở lên. Xem phiên bản đang có bằng lệnh `node --version`.
- [Claude Code](https://claude.com/claude-code), đã đăng nhập bằng lệnh `claude auth login`.

Mở terminal và chạy hai lệnh này. Trên Windows, hãy dùng PowerShell. Nếu dự án của bạn nằm trong WSL, hãy chạy trong cửa sổ WSL.

```sh
npm install -g https://github.com/huy-jack/hwee/releases/download/v1.43.0/hwee-1.43.0.tgz
hwee init
```

`hwee init` hỏi về profile và mật khẩu. Mỗi profile là một tài khoản Claude. Mật khẩu cần ít nhất 8 ký tự.

| Máy của bạn | Làm gì tiếp |
|---|---|
| Mac | Chạy `hwee start` và để cửa sổ terminal đó mở. Đóng cửa sổ thì Hwee dừng |
| Windows (bản thử nghiệm) | Giống Mac: chạy `hwee start` và để cửa sổ đó mở. Nên cài thêm [Git for Windows](https://git-scm.com/download/win) |
| Linux, WSL 2 | Không cần làm gì thêm. Hwee tự chạy cùng máy. Với WSL, hãy để một cửa sổ WSL mở |

Cuối cùng, mở http://127.0.0.1:5197 trong trình duyệt và đăng nhập bằng mật khẩu vừa đặt.

> [!IMPORTANT]
> Ai có mật khẩu này đều chạy được lệnh trên máy của bạn. Hãy đặt mật khẩu dài và không gửi cho người khác.

## 2. Mở phiên đầu tiên

1. Ở ô nhập bên dưới danh sách, chọn thư mục dự án. Nếu chưa thấy thư mục của bạn, chọn **Another folder…**
2. Viết việc bạn muốn Claude làm. Bạn có thể viết bằng tiếng Việt.
3. Nhấn Enter, hoặc bấm nút mũi tên lên.

Danh sách phiên được chia thành các nhóm:

| Nhóm | Nghĩa là |
|---|---|
| **Needs you** | Claude đang chờ bạn trả lời |
| **Working** | Claude đang làm việc |
| **Ready** | Claude đã xong, bạn có thể nhắn tiếp |
| **Earlier** | Phiên đã đóng. Nhắn một tin là phiên mở lại |

Khi không cần một phiên nữa, bấm dấu × trên dòng của phiên đó. Cuộc trò chuyện không bị xóa, phiên chỉ chuyển xuống **Earlier**.

## 3. Trả lời Claude

Phiên nào cần bạn sẽ nằm trên cùng, trong nhóm **Needs you**. Bạn có thể trả lời ngay từ danh sách.

| Claude cần gì | Bạn bấm |
|---|---|
| Xin phép chạy lệnh hoặc sửa file | **Allow once** để cho phép lần này, hoặc **Deny** để từ chối. Trong danh sách, nút cho phép tên là **Allow** |
| Xin phép cùng một việc nhiều lần | **Always allow in this session** để Claude không hỏi lại việc đó trong phiên này |
| Hỏi bạn một câu | Chọn một đáp án hoặc tự viết, rồi bấm **Send answers**. Bấm **Skip** để bỏ qua |

Hãy đọc lệnh trước khi cho phép. Nếu bạn không hiểu lệnh đó, bấm **Deny** và hỏi Claude lệnh đó làm gì.

Muốn nghe tóm tắt câu trả lời bằng tiếng Việt:

1. Chạy `hwee voice speak` một lần để tải giọng đọc (0,13 GB).
2. Mở **Settings**, mục **Messages**, rồi chọn **Tiếng Việt** ở phần **Spoken summary**.
3. Bấm **Speak** dưới câu trả lời của Claude. Bản tóm tắt có tính vào giới hạn sử dụng Claude của bạn.

Bạn cũng có thể nhập tin nhắn bằng giọng nói tiếng Việt: chạy `hwee voice vi` một lần (0,04 GB), rồi chọn **Tiếng Việt** ở phần Speech to text, cũng trong mục **Messages**.

## 4. Dùng trên điện thoại

Hwee phải đang chạy trên máy tính. Hãy chạy lệnh này trên máy đó:

```sh
hwee phone
```

1. Lệnh này cài và bật [Tailscale](https://tailscale.com), một mạng riêng giữa các thiết bị của bạn. Trước mỗi thay đổi, lệnh đều hỏi bạn.
2. Trên điện thoại, cài ứng dụng Tailscale, đăng nhập cùng tài khoản với máy tính và bật lên.
3. Dùng camera điện thoại quét mã QR trong terminal. Mã dùng được một lần, trong 10 phút. Đừng đưa mã cho người khác.
4. Bấm **Go on** và xác nhận bằng khuôn mặt, vân tay hoặc mã PIN. Bạn không cần nhập mật khẩu.
5. Với iPhone, làm theo màn hình để thêm Hwee vào màn hình chính, rồi mở Hwee từ đó. iPhone chỉ nhận thông báo theo cách này.
6. Bấm **Turn on notifications** để biết khi Claude cần bạn.

Sau đó, biểu tượng Hwee trên màn hình chính của iPhone hiện số phiên đang chờ bạn. Nếu bạn trả lời trên máy tính, số trên điện thoại chỉ đổi khi có thông báo mới hoặc khi bạn mở Hwee trên điện thoại.

Trên Android và Chrome, thông báo có thể có thêm nút **Allow** và **Deny**. Bấm hình chuông trong Hwee rồi bật **Allow and Deny in the notification**. Mục này ban đầu tắt, vì khi bật thì lệnh hiện cả trên màn hình khóa. Chỉ lệnh ngắn và không có dấu hiệu rủi ro mới có nút.

Nếu thích làm trên trang web, mở **Settings**, mục **Phone and devices**.

Điện thoại chỉ mở được Hwee khi máy tính không ở chế độ ngủ. Mở **Settings**, mục **Keep awake**, rồi bật **Keep the computer awake**. Hãy bật trước khi rời máy, vì Hwee không đánh thức được máy đã ngủ.

Nếu mất điện thoại, mở **Settings**, mục **Security**, đăng xuất điện thoại đó và xóa cả passkey của nó.

> [!WARNING]
> Lệnh `hwee phone --public` cho phép dùng Hwee mà không cần Tailscale trên điện thoại, nhưng khi đó ai trên internet cũng mở được trang đăng nhập. Cách này rủi ro hơn. Hãy đọc [phần tiếng Anh](README.md#on-your-phone-or-another-computer) trước khi dùng.

## 5. Cho Claude dùng Chrome của bạn

Claude có trình duyệt riêng, nhưng trình duyệt đó chưa đăng nhập vào đâu cả. Khi cần một trang web mà bạn đã đăng nhập, Claude có thể làm việc trong Chrome trên máy của bạn.

Kết nối Chrome đó một lần:

1. Mở Hwee trong Chrome mà bạn muốn Claude dùng. Vào **Settings**, mục **Security**, rồi cài tiện ích theo bốn bước ở đó: tải về, giải nén, bật Developer mode trong Chrome và nạp thư mục. Tệp phải đến từ `github.com/huy-jack/hwee`: hãy xem địa chỉ tải về. Khi có phiên bản mới của tiện ích, chép các tệp mới vào đúng thư mục đó, rồi nhấn nút mũi tên tròn trên thẻ của nó ở `chrome://extensions`. Hwee báo cho bạn khi có phiên bản mới.
2. Bấm **Connect a Chrome**. Sau đó bấm nút Hwee ở góc trên bên phải của Chrome và đặt tên cho Chrome này.

Sau đó, trong một phiên:

1. Mở khung trình duyệt và bấm **Use my Chrome**.
2. Một cửa sổ nhỏ hiện ra trong Chrome. Bấm **Allow**. Bạn không phải nhập gì cả.
3. Claude mở các tab riêng ở đó. Với mỗi trang web mà Claude cần, cửa sổ nhỏ sẽ hỏi bạn. **Allow** có hiệu lực cho đến khi bạn dừng. **Always allow** vẫn còn hiệu lực ở lần sau, khi bạn lại cho Claude dùng Chrome này.

Muốn bỏ một trang web, bấm nút Hwee trên Chrome, rồi bấm **Remove**. Ở đó bạn cũng có thể cho phép trang đang xem trước khi Claude hỏi.

Muốn dừng, bấm **Stop** trong khung trình duyệt hoặc ở nút Hwee trên Chrome. Quyền này cũng tự hết sau 30 phút Claude không làm gì.

> [!WARNING]
> Trên trang web bạn đã cho phép, Claude làm được mọi thứ bạn làm được: gửi, mua và xóa. Một trang web cũng có thể chứa chỉ dẫn giả để đánh lừa Claude. Hãy cho phép ít trang thôi, và đừng cho phép email hay ngân hàng nếu không thật sự cần.

- Trang web đã cho phép sẽ mở cho mọi phiên chạy trên Hwee này, cho đến khi bạn dừng.
- Claude không lấy được cookie đăng nhập và file trên máy của bạn. Khi trong trang có mật khẩu do bạn hoặc Chrome điền, Claude không xem được trang đó.

## 6. Khi gặp lỗi

Trước hết, hãy chạy lệnh này. Lệnh kiểm tra mọi thứ, và dòng nào có dấu `!!` là chỗ cần xem lại.

```sh
hwee doctor
```

| Bạn thấy | Cách xử lý |
|---|---|
| npm báo `EACCES`, hoặc Node.js quá cũ | Cài Node.js bằng [nvm](https://github.com/nvm-sh/nvm#installing-and-updating), mở terminal mới, chạy `nvm install 24`, rồi cài lại Hwee. Đừng dùng `sudo` |
| PowerShell báo không được chạy script | Gõ `hwee.cmd` thay cho `hwee`, và `npm.cmd` thay cho `npm` |
| Không mở được trang trên Mac hoặc Windows | Chạy lại `hwee start` và để cửa sổ terminal mở |
| Không mở được trang trên Linux hoặc WSL 2 | Chạy `hwee status` để xem Hwee có đang chạy không |
| Quên mật khẩu | Chạy `hwee password` để đặt mật khẩu mới |
| Nhập sai mật khẩu 5 lần | Chờ 15 phút rồi thử lại |
| Điện thoại không mở được Hwee | Bật Tailscale trên điện thoại, dùng cùng tài khoản với máy tính |
| Sau một thời gian, điện thoại không mở được Hwee nữa | Máy tính đã vào chế độ ngủ. Hãy đánh thức máy, rồi bật **Keep the computer awake** trong **Settings**, mục **Keep awake** |
| Mã QR hết hạn | Chạy lại `hwee phone` để tạo mã mới |
| Claude hết giới hạn sử dụng | Hwee cho biết khi nào giới hạn được đặt lại |

Khi có phiên bản mới, một dòng thông báo hiện phía trên danh sách. Mở **Settings**, mục **Updates**, rồi bấm **Update now**.

### Vẫn chưa được?

1. Chạy `hwee doctor --share`. Kết quả không có tên profile, email và địa chỉ của bạn.
2. Mở [mẫu báo lỗi](https://github.com/huy-jack/hwee/issues/new?template=problem.yml) và dán kết quả vào. Bạn cần tài khoản GitHub, và có thể viết bằng tiếng Việt.

Ai cũng đọc được báo cáo trên GitHub. Đừng ghi mật khẩu, khóa hoặc code riêng tư, kể cả trong ảnh chụp màn hình.
