import type { CatalogEntry } from "../translate";

/**
 * trackingServices (hubs, dispatch, custody, shipper GPS, simulation). The source
 * sentences are Vietnamese; `{name}` placeholders match any text in the source.
 */
export const TRACKING_CATALOG: readonly CatalogEntry[] = [
  // Who you are
  { key: "tracking.notHubStaff", vi: "Bạn không phải nhân viên của kho nào", en: "You aren't staff at any hub" },
  { key: "tracking.notShipper", vi: "Bạn không phải shipper của kho nào", en: "You aren't a shipper at any hub" },
  { key: "tracking.shipperLeftHub", vi: "Bạn không còn là shipper của kho", en: "You're no longer a shipper at this hub" },
  { key: "tracking.carrierLeftHub", vi: "Người này không còn là người chở của kho nào", en: "This person is no longer a driver at any hub" },
  { key: "tracking.carrierNotInHub", vi: "Không tìm thấy người chở này ở kho của bạn", en: "This driver isn't at your hub" },
  { key: "tracking.driverAlreadyOn", vi: "Người này đang bật nhận việc rồi", en: "This driver is already taking jobs" },
  { key: "tracking.driverAskedLately", vi: "Kho vừa nhắn người này, hãy đợi vài phút rồi nhắn lại", en: "Your hub just messaged this driver, please wait a few minutes" },
  { key: "tracking.roleMismatch", vi: "Tài khoản không đúng vai trò để gán", en: "This account doesn't have the right role to be assigned" },
  { key: "tracking.accountCheckFailed", vi: "Chưa kiểm tra được tài khoản, hãy thử lại", en: "Couldn't check the account, please try again" },

  // Not found
  { key: "tracking.dispatchNotFound", vi: "Không tìm thấy lượt giao việc", en: "Assignment not found" },
  { key: "tracking.requestNotFound", vi: "Không tìm thấy yêu cầu", en: "Request not found" },
  { key: "tracking.shipmentNotFound", vi: "Không tìm thấy thông tin vận chuyển", en: "Shipment details not found" },
  { key: "tracking.hubNotFound", vi: "Không tìm thấy kho", en: "Hub not found" },
  { key: "tracking.ordersNotFound", vi: "Không tìm thấy đơn {missing}", en: "Order {missing} not found" },
  { key: "tracking.orderGone", vi: "Đơn này không còn nữa", en: "This order no longer exists" },

  // Dispatch to carriers
  { key: "tracking.parcelCount", vi: "Hãy chọn từ 1 đến {MAX_PARCELS} kiện", en: "Choose 1 to {MAX_PARCELS} parcels" },
  { key: "tracking.parcelsDuplicated", vi: "Danh sách kiện bị trùng", en: "The parcel list has duplicates" },
  { key: "tracking.parcelsInvalid", vi: "Danh sách kiện không hợp lệ", en: "The parcel list is invalid" },
  { key: "tracking.parcelsMax", vi: "Mỗi lần tối đa {max} kiện", en: "At most {max} parcels at a time" },
  { key: "tracking.parcelsSameNextStop", vi: "Các kiện phải cùng điểm đến kế tiếp", en: "Parcels must share the same next stop" },
  { key: "tracking.orderNotWaiting", vi: "Đơn {orderId} không chờ giao ở kho của bạn", en: "Order {orderId} isn't waiting for delivery at your hub" },
  { key: "tracking.orderNoCarrier", vi: "Đơn {orderId} đi bằng máy bay hoặc tàu biển, không cần giao cho người chở", en: "Order {orderId} travels by air or sea and needs no driver" },
  { key: "tracking.orderWithOther", vi: "Đơn {orderId} đang được giao cho người khác", en: "Order {orderId} is already assigned to someone else" },
  { key: "tracking.orderMovedOn", vi: "Đơn này đã chuyển cho người khác", en: "This order has been handed to someone else" },
  { key: "tracking.orderTaken", vi: "Đơn này đã có người nhận", en: "This order has already been taken" },
  { key: "tracking.someParcelAssigned", vi: "Có kiện đang được giao cho người khác", en: "Some parcels are assigned to someone else" },
  { key: "tracking.noCarrier", vi: "Kho chưa có người chở, hãy nhờ admin thêm", en: "This hub has no drivers yet, ask an admin to add some" },
  { key: "tracking.noShipper", vi: "Kho chưa có shipper giao tới khách, hãy nhờ admin thêm", en: "This hub has no customer-delivery shippers yet, ask an admin to add some" },
  { key: "tracking.noCarrierBigEnough", vi: "Không ai chở đủ {length} kiện, hãy chia nhỏ", en: "No one can carry {length} parcel(s), split them up" },
  { key: "tracking.carrierWrongLeg", vi: "Người này không chở được chặng này", en: "This person can't carry this leg" },
  { key: "tracking.carrierOffDuty", vi: "Người này đang nghỉ", en: "This person is off duty" },
  { key: "tracking.carrierFull", vi: "Người này không còn đủ chỗ", en: "This person has no room left" },
  { key: "tracking.carrierBusyReply", vi: "Người này đang trả lời một đơn khác", en: "This person is answering another order" },
  { key: "tracking.youCantCarryLeg", vi: "Bạn không chở được chặng này", en: "You can't carry this leg" },
  { key: "tracking.youHaveNoRoom", vi: "Bạn không còn đủ chỗ cho đơn này", en: "You don't have room for this order" },
  { key: "tracking.youAlreadyAccepted", vi: "Bạn đã nhận đơn này", en: "You've already accepted this order" },
  { key: "tracking.handedOverNoCancel", vi: "Hàng đã bàn giao, không huỷ được", en: "The goods are handed over, so this can't be cancelled" },
  { key: "tracking.dispatchCanceled", vi: "Lượt giao việc đã huỷ", en: "The assignment was cancelled" },
  { key: "tracking.tryAgain", vi: "Hãy thử lại", en: "Please try again" },
  { key: "tracking.missingAcceptState", vi: "Thiếu trạng thái nhận việc", en: "The accept status is missing" },
  { key: "tracking.invalidAction", vi: "Thao tác không hợp lệ", en: "Invalid action" },

  // Custody and scans
  { key: "tracking.carrierNoteMax", vi: "Hãng và số hiệu tối đa {MAX_NOTE} ký tự", en: "The airline or shipping line and number can be at most {MAX_NOTE} characters" },
  { key: "tracking.carrierNoteRequired", vi: "Hãy nhập hãng hoặc số hiệu", en: "Enter an airline or shipping line, or a number" },
  { key: "tracking.carrierNoteInvalid", vi: "Hãng và số hiệu không hợp lệ", en: "The airline or shipping line and number are invalid" },
  { key: "tracking.carrierNoteLegOnly", vi: "Chỉ ghi hãng và số hiệu cho chặng máy bay, tàu biển", en: "Airline or shipping line and number can only be recorded for air and sea legs" },
  { key: "tracking.notYourParcel", vi: "Bạn không chở kiện này", en: "You aren't carrying this parcel" },
  { key: "tracking.parcelNotHandedToYou", vi: "Kiện này chưa được bàn giao cho bạn", en: "This parcel hasn't been handed to you yet" },
  { key: "tracking.nobodyYet", vi: "Chưa có người nhận đơn này", en: "No one has taken this order yet" },
  { key: "tracking.nothingToHandOver", vi: "Không còn kiện nào để bàn giao", en: "No parcels left to hand over" },
  { key: "tracking.parcelNotWaitingHandover", vi: "Kiện không còn chờ bàn giao trong lượt này", en: "This parcel is no longer waiting for handover in this assignment" },
  { key: "tracking.orderNotFromHub", vi: "Đơn này không đi từ kho của bạn", en: "This order doesn't leave from your hub" },
  { key: "tracking.arrivedNoEdit", vi: "Hàng đã tới nơi, không sửa được nữa", en: "The goods have arrived and can't be edited anymore" },
  { key: "tracking.orderCanceled", vi: "Đơn hàng đã bị huỷ", en: "The order was cancelled" },
  { key: "tracking.shipperDelivering", vi: "Đơn đang do shipper giao, chỉ shipper xác nhận được", en: "A shipper is delivering this order, only the shipper can confirm" },
  { key: "tracking.scanInvalidForState", vi: "Thao tác quét không hợp lệ với trạng thái hiện tại của đơn hàng", en: "This scan isn't valid for the order's current status" },
  { key: "tracking.carrierJustChanged", vi: "Người chở kiện này vừa thay đổi", en: "The driver of this parcel just changed" },
  { key: "tracking.assignShipperFirst", vi: "Hãy giao đơn cho shipper trước", en: "Assign the order to a shipper first" },
  { key: "tracking.otherShipperTook", vi: "Shipper khác đã nhận đơn này", en: "Another shipper has taken this order" },
  { key: "tracking.noCarrierYet", vi: "Chưa có người nhận chở kiện này", en: "No one has taken this parcel yet" },
  { key: "tracking.scanInvalid", vi: "Dữ liệu quét không hợp lệ", en: "The scan data is invalid" },
  { key: "tracking.shipperIdInvalid", vi: "Mã shipper không hợp lệ", en: "The shipper ID is invalid" },
  { key: "tracking.hubIdMissing", vi: "Thiếu mã kho", en: "The hub ID is missing" },
  { key: "tracking.deliveryResultInvalid", vi: "Kết quả giao hàng không hợp lệ", en: "The delivery result is invalid" },

  // Carriers and requests
  { key: "tracking.carrierTypeInvalid", vi: "Loại người chở không hợp lệ", en: "The driver type is invalid" },
  { key: "tracking.capacityRange", vi: "Sức chở cần từ 1 đến {MAX_CAPACITY} kiện", en: "Capacity must be 1 to {MAX_CAPACITY} parcels" },
  { key: "tracking.typeOrCapacity", vi: "Hãy chọn loại người chở, hoặc sức chở từ 1 đến {MAX_CAPACITY} kiện", en: "Choose a driver type, or a capacity of 1 to {MAX_CAPACITY} parcels" },
  { key: "tracking.holdingTooMany", vi: "Người này đang giữ {length} kiện, sức chở không thể thấp hơn", en: "This person is holding {length} parcel(s), so capacity can't be lower" },
  { key: "tracking.hasCustomerOrders", vi: "Người này còn đơn giao tới khách nên chưa đổi sang xe hàng được", en: "This person still has customer deliveries, so they can't switch to a truck yet" },
  { key: "tracking.nothingToUpdate", vi: "Không có gì để cập nhật", en: "Nothing to update" },
  { key: "tracking.codeTaken", vi: "Mã số này đã có người dùng", en: "This code is already in use" },
  { key: "tracking.codeLength", vi: "Mã số cần từ 1 đến {max} ký tự", en: "The code must be 1 to {max} characters" },
  { key: "tracking.plateLength", vi: "Biển số cần từ 1 đến {max} ký tự", en: "The plate number must be 1 to {max} characters" },
  { key: "tracking.vehicleTypeLength", vi: "Loại xe cần từ 1 đến {max} ký tự", en: "The vehicle type must be 1 to {max} characters" },
  { key: "tracking.requestDecided", vi: "Yêu cầu này đã được xử lý", en: "This request has already been handled" },
  { key: "tracking.reasonLength", vi: "Lý do cần từ {MIN_REASON} đến {MAX_REASON} ký tự", en: "The reason must be {MIN_REASON} to {MAX_REASON} characters" },
  { key: "tracking.moveHolding", vi: "Còn {held} kiện chưa giao xong nên chưa chuyển sang kho này được", en: "{held} parcel(s) still to finish, so moving to this hub isn't possible yet" },
  { key: "tracking.moveNotAllowed", vi: "Không chuyển sang kho này được", en: "Moving to this hub isn't possible" },
  { key: "tracking.sameAsCurrent", vi: "Giá trị này giống hiện tại", en: "This value is the same as the current one" },
  { key: "tracking.requestPending", vi: "Bạn đang có một yêu cầu chờ duyệt", en: "You already have a request waiting for review" },
  { key: "tracking.requestLimit", vi: "Bạn chỉ được gửi {PER_WINDOW} yêu cầu mỗi 30 ngày", en: "You can send only {PER_WINDOW} requests every 30 days" },
  { key: "tracking.rejectReasonRequired", vi: "Hãy ghi lý do từ chối", en: "Enter a reason for rejecting" },

  // Messages
  { key: "tracking.chatNoDriver", vi: "Không tìm thấy người chở có mã số này", en: "No driver has this code" },
  { key: "tracking.chatOwnBuyers", vi: "Bạn chỉ nhắn được cho khách của đơn bạn đang giao", en: "You can only message buyers of orders you are delivering" },
  { key: "tracking.chatLength", vi: "Tin nhắn cần từ 1 đến {MAX_TEXT} ký tự", en: "A message must be 1 to {MAX_TEXT} characters" },
  { key: "tracking.chatTooFast", vi: "Bạn nhắn nhanh quá, hãy đợi một phút", en: "You're sending too fast, please wait a minute" },
  { key: "tracking.chatOrderOver", vi: "Bạn không còn giao đơn này nên không nhắn thêm được", en: "You're no longer delivering this order, so you can't write more" },
  { key: "tracking.chatNoCarrier", vi: "Đơn này hiện chưa có người giao để nhắn", en: "Nobody is delivering this order right now" },

  // A new time after a failed delivery
  { key: "tracking.redeliverTaken", vi: "Shipper đã nhận đơn nên không đổi giờ được nữa", en: "A shipper already has this order, so the time can't be changed" },
  { key: "tracking.redeliverNotNow", vi: "Đơn này hiện không hẹn giao lại được", en: "A new delivery time can't be set for this order right now" },
  { key: "tracking.redeliverSlotGone", vi: "Buổi này không còn chọn được, hãy chọn buổi khác", en: "This time can no longer be chosen, please pick another" },

  // Location
  { key: "tracking.coordsInvalid", vi: "Toạ độ không hợp lệ", en: "The coordinates are invalid" },
  { key: "tracking.locationFailed", vi: "Không cập nhật được vị trí, thử lại sau", en: "Couldn't update the location, please try again later" },
  { key: "tracking.notYourOrder", vi: "Bạn không được giao đơn này", en: "This order isn't assigned to you" },
  { key: "tracking.orderNotDelivering", vi: "Đơn hàng không trong trạng thái đang giao", en: "The order isn't out for delivery" },
  { key: "tracking.positionInvalid", vi: "Vị trí không hợp lệ", en: "The location is invalid" },

  // Request bodies
  { key: "tracking.refusalInvalid", vi: "Lý do từ chối không hợp lệ", en: "That reason for declining is not valid" },
  { key: "tracking.lentBusy", vi: "Bạn vừa nhận việc khác nên không giúp được kho này", en: "You took other work meanwhile, so you cannot help this hub" },
  { key: "tracking.bodyInvalid", vi: "Dữ liệu gửi lên không hợp lệ", en: "The submitted data is invalid" },

  // Simulation
  { key: "tracking.simSpeed", vi: "Tốc độ mô phỏng phải là số nguyên từ 1 đến 3600", en: "The simulation speed must be a whole number from 1 to 3600" },
  { key: "tracking.simRunning", vi: "Đơn hàng đang được mô phỏng", en: "This order is already being simulated" },
  { key: "tracking.simFinished", vi: "Đơn hàng đã kết thúc, không thể mô phỏng", en: "This order has finished and can't be simulated" },
];
